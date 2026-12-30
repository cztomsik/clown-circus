import { useState, useEffect } from 'preact/hooks';
import { invalidate } from '@cztomsik/preact-utils';
import { api } from './api';
import { fileToDataURL, isImageFile } from './image';

// crypto.randomUUID needs a secure context; a LAN-IP phone isn't one — fallback id only needs thumbnail uniqueness.
const uid = () =>
  (crypto.randomUUID
    ? crypto.randomUUID()
    : `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

export const useSessionView = (current, { onFlash, onLoaded, onDeselect }) => {
  const [view, setView] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);
  const patch = (p) => setView((v) => (v ? { ...v, ...p } : v));
  useEffect(() => {
    if (!current) { setView(null); return; }
    // Each generation cancels the previous stream and never shows the old session's transcript mid-fetch.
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
        status: (s) => { patch({ status: s.status, last_error: s.last_error }); invalidate(api.sessions.list); },
        done: (d) => patch({ tokens: d.total_tokens }),
        error: (err) => { patch({ status: 'error' }); onFlash(err.message); invalidate(api.sessions.list); },
        refresh: () => { closeStream(); reload(); },
      }, () => {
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
