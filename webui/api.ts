// All client → server traffic (REST + SSE), apart from the Preact components:
// no DOM, no Preact; the only place that knows the REST shape. Provider
// responses are proxied verbatim, so normalising them is this module's job —
// no component ever parses a raw provider payload.
import type { WireEvent } from '../server/hub.ts';

// A provider's models as the client knows them: `ids` in endpoint order, plus
// the vision-capable subset. Providers name their models `id` or `name` (some
// hand back bare strings), and only llama.cpp reports
// `architecture.input_modalities` — a provider without the field is assumed
// capable, so an unlisted model is never wrongly denied images.
export type ModelList = { ids: string[]; vision: Set<string> };

// The read of a `models` query that hasn't resolved (or is disabled): one
// shared value, so callers never branch on undefined.
export const NO_MODELS: ModelList = { ids: [], vision: new Set<string>() };

// SSE handlers keyed by event name, payloads taken from the server's
// WireEvent union (type-only import — erased at bundle time).
export type SseHandlers = {
  [E in WireEvent as E['event']]?: (data: Extract<WireEvent, { event: E['event'] }>['data']) => void;
};

// JSON REST transport: throws Error(message) on non-2xx (message from the
// server's { error: { message } }; the error's `code` is attached too).
const request = async (path: string, opts: RequestInit = {}) => {
  const r = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`;
    let code;
    try { const e = (await r.json()).error; msg = e?.message ?? msg; code = e?.code; } catch {}
    throw Object.assign(new Error(msg), { code });
  }
  return r.status === 204 ? null : r.json();
};
const get = (path: string) => request(path);
const post = (path: string, body?: unknown) => request(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const put = (path: string, body: unknown) => request(path, { method: 'PUT', body: JSON.stringify(body) });
const del = (path: string) => request(path, { method: 'DELETE' });

export const api = {
  config: {
    get: () => get('/config'),
  },
  providers: {
    list: async () => (await get('/providers')).data,
    create: (args: { name: string; base_url: string; api_key?: string }) => post('/providers', args),
    update: (id: string, args: { base_url?: string; api_key?: string | null }) => put(`/providers/${id}`, args),
    remove: (id: string) => del(`/providers/${id}`),
    models: async (id: string): Promise<ModelList> => {
      const raw = (await get(`/providers/${id}/models`)).data ?? [];
      const ids: string[] = [];
      const vision = new Set<string>();
      for (const m of raw) {
        const mid = m?.id ?? m?.name ?? m;
        if (!mid) continue;
        ids.push(mid);
        const modalities = m?.architecture?.input_modalities;
        if (!Array.isArray(modalities) || modalities.includes('image')) vision.add(mid);
      }
      return { ids, vision };
    },
  },
  sessions: {
    list: () => get('/sessions'),
    get: (id: string) => get(`/sessions/${id}`),
    create: (args: { cwd: string; model: string; reasoning_effort: string; create?: boolean }) =>
      post('/sessions', args),
    delete: (id: string) => del(`/sessions/${id}`),
    send: (id: string, args: { message: string | any[]; model: string; reasoning_effort: string }) =>
      post(`/sessions/${id}/messages`, args),
    stop: (id: string) => post(`/sessions/${id}/stop`),
    retry: (id: string) => post(`/sessions/${id}/retry`),
    retryTurn: (id: string) => post(`/sessions/${id}/retry-turn`),
    undo: (id: string) => post(`/sessions/${id}/undo`),
    undoTurn: (id: string) => post(`/sessions/${id}/undo-turn`),
    clear: (id: string) => post(`/sessions/${id}/clear`),
    trim: (id: string, keep: number) => post(`/sessions/${id}/trim`, { keep }),
    compact: (id: string) => post(`/sessions/${id}/compact`),
    init: (id: string) => post(`/sessions/${id}/init`),
    archive: (id: string) => post(`/sessions/${id}/archive`),
    unarchive: (id: string) => post(`/sessions/${id}/unarchive`),
    fork: (id: string) => post(`/sessions/${id}/fork`),

    // Open the SSE stream for one session at `since` (the event_seq of the
    // snapshot the view was built from): `handlers` maps an event name to a
    // callback with the JSON-parsed `data`. No auto-reconnect — a dropped
    // stream or a 410 gap fires `onError` and the caller takes a new snapshot;
    // returns close().
    events: (id: string, since: number, handlers: SseHandlers, onError: () => void) => {
      const es = new EventSource(`/sessions/${id}/events?since=${since}`);
      for (const [name, fn] of Object.entries(handlers)) {
        if (!fn) continue;
        es.addEventListener(name, (e) => {
          const me = e as MessageEvent;
          if (me.data) fn(JSON.parse(me.data));
        });
      }
      es.onerror = () => onError();
      return () => es.close();
    },
  },
};
