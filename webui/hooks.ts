// Shared Preact hooks: each owns its own state + effects, and app.tsx wires
// them together, keeping only the cross-cutting orchestration. Anything one
// hook needs from another (a flash callback, the refresher) is passed in.

import { useState, useEffect, useRef, type Dispatch, type StateUpdater } from 'preact/hooks';
import { api } from './api';
import { modelId, isVisionModel } from './util';
import { fileToDataURL, isImageFile } from './image';

// Attachment id. crypto.randomUUID() is only exposed in *secure* contexts
// (https / localhost); a phone that reaches the server over a LAN IP is not,
// so fall back to a non-crypto id. It only needs to be unique among the
// current thumbnails (Preact keys + remove-by-id).
const uid = () =>
  (crypto.randomUUID
    ? crypto.randomUUID()
    : `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

const readStored = <T>(key: string, initial: T): T => {
  try { const raw = localStorage.getItem(key); return raw === null ? initial : JSON.parse(raw); }
  catch { return initial; }
};

// Persistent state, JSON-encoded in localStorage: restored on mount / key
// change, written on value change; null removes the key, a falsy key disables
// persistence. The effects are keyed differently — restore on `key`, write on
// `v` — so a key change can't write the old value under the new key.
export const useLocalStorage = <T>(key: string | null, initial: T): [T, Dispatch<StateUpdater<T>>] => {
  const [v, setV] = useState(() => (key ? readStored(key, initial) : initial));
  useEffect(() => { if (key) setV(readStored(key, initial)); }, [key]);
  useEffect(() => {
    if (!key) return;
    try { v == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(v)); }
    catch {}
  }, [v]);
  return [v, setV];
};

export const useFlash = () => {
  const [flash, setFlash] = useState<string | null>(null);
  const timer = useRef<NodeJS.Timeout | undefined>(undefined);
  const flashMsg = (msg: string) => {
    setFlash(msg);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(null), 6000);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return { flash, flashMsg };
};

// Light/dark theme, persisted on <html data-theme> so the CSS tokens recolour;
// the meta[name=theme-color] (mobile status bar) follows the palette.
const THEME_COLOR: Record<string, string> = { dark: '#1c1c1e', light: '#f4f4f6' };
export const useTheme = () => {
  const [theme, setTheme] = useLocalStorage('clown-circus-theme', 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme] ?? THEME_COLOR.dark);
  }, [theme]);
  return { theme, toggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) };
};

// The session list: fetched on mount and re-polled every 10s, archived included (the sidebar splits client-side).
export const useSessions = () => {
  const [sessions, setSessions] = useState([]);
  const refresh = async () => {
    let list;
    try { list = await api.sessions.list({ includeArchived: true }); } catch { return; }
    setSessions(list);
  };
  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 10000);
    return () => clearInterval(t);
  }, []);
  return { sessions, refresh };
};

export const useProviders = () => {
  const [providers, setProviders] = useState([]);
  const refresh = async () => {
    try { setProviders((await api.providers.list()) ?? []); } catch {}
  };
  useEffect(() => { void refresh(); }, []);
  return { providers, refresh };
};

// Last successful model list per provider — the picker's provider rows read
// counts from it without fetching the providers they aren't browsing.
const modelCache = new Map();
export const cachedModels = (id) => modelCache.get(id) ?? null;
// A base_url edit invalidates the list — drop it so rows don't show stale counts.
export const clearModels = (id) => modelCache.delete(id);

export const useModelsFor = (providerId) => {
  const [bump, setBump] = useState(0);
  const [state, setState] = useState({ forProvider: null, ids: [], vision: new Set(), loading: false, error: null });
  useEffect(() => {
    if (!providerId) { setState({ forProvider: null, ids: [], vision: new Set(), loading: false, error: null }); return; }
    let live = true;
    setState((s) => ({ ...s, forProvider: providerId, ids: [], vision: new Set(), loading: true, error: null }));
    (async () => {
      try {
        const list = (await api.providers.models(providerId)) ?? [];
        if (!live) return;
        const ids = [];
        const vision = new Set();
        for (const m of list) {
          const id = modelId(m);
          if (!id) continue;
          ids.push(id);
          if (isVisionModel(m)) vision.add(id);
        }
        modelCache.set(providerId, { ids, vision });
        setState({ forProvider: providerId, ids, vision, loading: false, error: null });
      } catch (err) {
        if (live) setState({ forProvider: providerId, ids: [], vision: new Set(), loading: false, error: err.message });
      }
    })();
    return () => { live = false; };
  }, [providerId, bump]);
  return { ...state, reload: () => setBump((b) => b + 1) };
};

// The open session's live view + its SSE subscription. Every view is built by
// the same generation: cancel the previous generation (close its stream),
// `setView(null)` (never show the previous session's transcript mid-fetch),
// fetch `GET /sessions/:id`, open SSE at the snapshot's `event_seq` (replaying
// anything that landed while the fetch was in flight). Selection, a `refresh`
// event, a dropped stream, and a 410 gap all funnel into one `reload()`.
// Cancelled generations ignore their responses and events, so rapid switching
// can't clobber. Fetch failure: 404 → onDeselect (the app decides); other
// errors retry with backoff (a network blip must not close an open session).
// `onLoaded` gets the raw detail once per successful generation load — the app
// syncs newCwd/modelRef/effort from it (a callback, not a view-keyed effect).
// `onDeselect(id, message)` reports a 404 on the detail; the app acts (flash +
// close) only if the selection still owns the id — a self-delete has already
// selected the successor by the time this 404 lands, and must not be clobbered.
export const useSessionView = (current, { refresh, onFlash, onLoaded, onDeselect }) => {
  const [view, setView] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);
  const patch = (p) => setView((v) => (v ? { ...v, ...p } : v));
  useEffect(() => {
    if (!current) { setView(null); return; }
    let live = true;
    let closeSse: (() => void) | null = null; // the api.sessions.events handle (a close() function)
    let retryTimer: NodeJS.Timeout | undefined;
    let retryDelay = 1000;
    const closeStream = () => { closeSse?.(); closeSse = null; };
    const connect = (since: number) => {
      closeStream();
      closeSse = api.sessions.events(current, since, {
        message: (d) => setView((v) => (v ? { ...v, messages: [...v.messages, d.message] } : v)),
        remove: ({ ids }) => {
          const drop = new Set(ids);
          setView((v) => (v ? { ...v, messages: v.messages.filter((m) => !drop.has(m.id)) } : v));
        },
        status: (s) => { patch({ status: s.status, last_error: s.last_error }); refresh(); },
        done: (d) => patch({ tokens: d.total_tokens }),
        error: (err) => { patch({ status: 'error' }); onFlash(err.message); refresh(); },
        // clear/trim/compact rewrote the transcript wholesale — new snapshot.
        refresh: () => { closeStream(); reload(); },
      }, () => {
        // Dropped stream / 410 gap: no auto-reconnect — new snapshot.
        if (live) { closeStream(); reload(); }
      });
    };
    const load = async () => {
      setView(null);
      try {
        const d = await api.sessions.get(current);
        if (!live) return; // a cancelled generation's response can't clobber
        setView({
          id: d.id, cwd: d.cwd, model: d.model, status: d.status, last_error: d.last_error,
          messages: d.messages, tokens: d.total_tokens,
          archived: d.archived, title: d.title,
        });
        onLoaded(d);
        retryDelay = 1000;
        connect(d.event_seq);
      } catch (err) {
        if (!live) return;
        if (err.code === 'not_found') { onDeselect(current, err.message); return; }
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => void load(), retryDelay);
        retryDelay = Math.min(retryDelay * 2, 10000);
      }
    };
    void load();
    return () => { live = false; clearTimeout(retryTimer); closeStream(); };
  }, [current, reloadKey]);
  return { view, patch };
};

// Composer image attachments: the thumbnail list + add/remove controls; `set`
// is exposed so a failed send can roll back the optimistic clear.
export const useAttachments = (onFlash: (msg: string) => void) => {
  const [attachments, set] = useState([]);
  const addFiles = async (fileList: File[]) => {
    const files = Array.from(fileList ?? []);
    if (!files.length) return;
    const valid = files.filter(isImageFile);
    if (!valid.length) { onFlash('no supported image in that'); return; }
    try {
      const items = await Promise.all(valid.map(async (f) => ({
        id: uid(),
        name: f.name || 'image',
        dataUrl: await fileToDataURL(f),
      })));
      set((prev) => [...prev, ...items]);
    } catch (err) { onFlash(`couldn't read image: ${err?.message ?? err}`); }
  };
  const removeAttachment = (id: string) => set((prev) => prev.filter((a) => a.id !== id));
  return { attachments, set, addFiles, removeAttachment };
};
