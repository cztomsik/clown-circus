// Shared Preact hooks. Preact supports the same hooks as React, so much of
// app.tsx's state + side effects live here as small composable hooks: each owns
// its own state and effects, and app.tsx wires them together, keeping only the
// cross-cutting orchestration (select / send / actions) that needs several at
// once. No DOM-global state leaks between hooks — anything one hook needs from
// another (e.g. a flash callback, the sessions refresher) is passed in.

import { useState, useEffect, useRef } from 'preact/hooks';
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

const readStored = (key, initial) => {
  try { const raw = localStorage.getItem(key); return raw === null ? initial : JSON.parse(raw); }
  catch { return initial; }
};

// Persistent state, JSON-encoded in localStorage. Restored on mount and when
// the key changes (falling back to `initial` on an absent key or any parse
// error), and written on every value change; null/undefined removes the key so
// a cleared value isn't left stale. A falsy key disables persistence entirely
// (nothing is read or written). The two effects are deliberately keyed
// differently — restore on `key`, write on `v` — so a key change (still-old
// `v`) can't write the old value under the new key.
export const useLocalStorage = (key, initial) => {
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
  const [flash, setFlash] = useState(null);
  const timer = useRef(null);
  const flashMsg = (msg) => {
    setFlash(msg);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(null), 6000);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return { flash, flashMsg };
};

// Light/dark theme, persisted and reflected on <html data-theme> so the CSS
// tokens recolour. Toggling flips between the two. The
// meta[name=theme-color] (mobile status bar, see index.html) follows the
// palette's --color-bg.
const THEME_COLOR = { dark: '#1c1c1e', light: '#f4f4f6' };
export const useTheme = () => {
  const [theme, setTheme] = useLocalStorage('clown-circus-theme', 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme] ?? THEME_COLOR.dark);
  }, [theme]);
  return { theme, toggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) };
};

// The session list: fetched on mount and re-polled every 10s. Archived sessions
// are fetched too (toggle-agnostic poll); the sidebar splits them client-side.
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
        setState({ forProvider: providerId, ids, vision, loading: false, error: null });
      } catch (err) {
        if (live) setState({ forProvider: providerId, ids: [], vision: new Set(), loading: false, error: err.message });
      }
    })();
    return () => { live = false; };
  }, [providerId, bump]);
  return { ...state, reload: () => setBump((b) => b + 1) };
};

// The open session's live view + its SSE subscription. `view` is the detail
// object ({ id, cwd, model, status, last_error, messages, tokens, archived });
// `patch(p)` merges a partial in (no-op when nothing is open), `setView`
// replaces it wholesale (select), `clear` nulls it (delete). The SSE handlers
// call `refresh` (to bump list counts) and `onFlash` (on errors) — both passed
// in so this hook doesn't own those concerns.
export const useSessionView = (current, { refresh, onFlash }) => {
  const [view, setView] = useState(null);
  const patch = (p) => setView((v) => (v ? { ...v, ...p } : v));
  useEffect(() => {
    if (!current) return;
    return api.sessions.events(current, {
      message: (d) => setView((v) => (v ? { ...v, messages: [...v.messages, d.message] } : v)),
      history: (h) => patch({ messages: h.messages }),
      remove: ({ ids }) => {
        const drop = new Set(ids);
        setView((v) => (v ? { ...v, messages: v.messages.filter((m) => !drop.has(m.id)) } : v));
      },
      status: (s) => { patch({ status: s.status, last_error: s.last_error }); refresh(); },
      done: (d) => patch({ tokens: d.total_tokens }),
      error: (err) => { patch({ status: 'error' }); onFlash(err.message); refresh(); },
    });
  }, [current]);
  return { view, setView, patch, clear: () => setView(null) };
};

// Composer image attachments: the thumbnail list + the add/remove/set controls.
// `onFlash` surfaces read/validation errors. `set` is exposed so a failed send
// can roll back the optimistic clear.
export const useAttachments = (onFlash) => {
  const [attachments, set] = useState([]);
  const addFiles = async (fileList) => {
    const files = Array.from(fileList ?? []);
    if (!files.length) return;
    const valid = files.filter(isImageFile);
    if (!valid.length) { onFlash('no supported image in that'); return; }
    try {
      const items = await Promise.all(valid.map(async (f: any) => ({
        id: uid(),
        name: f.name || 'image',
        dataUrl: await fileToDataURL(f),
      })));
      set((prev) => [...prev, ...items]);
    } catch (err) { onFlash(`couldn't read image: ${err?.message ?? err}`); }
  };
  const removeAttachment = (id) => set((prev) => prev.filter((a) => a.id !== id));
  return { attachments, set, addFiles, removeAttachment };
};
