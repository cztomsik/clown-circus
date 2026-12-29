import { render } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { api, NO_MODELS } from './api';
import { baseName, parseCommand, parseModelRef, SLASH_COMMANDS, sessionTitle } from './util';
import { prepareImageDataURL } from './image';
import { useSessionView, useAttachments } from './hooks';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { Main } from './Main';
import { useQuery, useFlash, useMediaQuery, useLocalStorage, useTheme, invalidate } from '@cztomsik/preact-utils';

// Composer-draft localStorage key per session (a useLocalStorage slot, removed with the session).
const inputKey = (id) => `clown-circus-input-${id}`;
// Palette per theme for the <meta name=theme-color> mirror (mobile status bar):
// index.html ships the dark default, the effect below keeps it in sync at runtime.
const THEME_COLOR: Record<string, string> = { dark: '#1c1c1e', light: '#f4f4f6' };
// Deep link #/session/<id> — the routing source: select() writes it, close
// clears it, load / back-forward re-derive the open session from it.
const parseHash = () => location.hash.match(/^#\/session\/(.+)$/)?.[1] ?? null;
// /trim's default turn count when none is typed — a web-UI convenience; the
// REST endpoint needs an explicit `keep`.
const TRIM_KEEP_DEFAULT = 5;
// Session-action name (Header ⋮ menu keys, composer slash commands) → api method; every method has shape (id, arg?).
const ACTIONS = {
  'undo': api.sessions.undo, 'undo-turn': api.sessions.undoTurn,
  'retry': api.sessions.retry, 'retry-turn': api.sessions.retryTurn,
  'init': api.sessions.init, 'compact': api.sessions.compact,
  'clear': api.sessions.clear, 'trim': api.sessions.trim,
  'fork': api.sessions.fork, 'archive': api.sessions.archive,
  'unarchive': api.sessions.unarchive,
};
// The ACTIONS keys the composer dispatches (archive/unarchive are ⋮-menu only) — all share runCommand's plain path.
const ACTION_CMDS = new Set(['undo', 'undo-turn', 'retry', 'retry-turn', 'init', 'compact', 'clear', 'fork']);

// ── root component: wires the hooks, keeps cross-cutting orchestration ─────
const App = () => {
  const { flashMsg } = useFlash();
  const { theme } = useTheme();
  const { data: sessions = [] } = useQuery(api.sessions.list, []);
  const { data: providers = [] } = useQuery(api.providers.list, []);
  // Model ref ("<provider>:<model>") the next send/create runs on — pre-filled
  // from the open session's pin (select()); an empty ref takes the first model
  // once a list loads. (No server-side default.)
  const [modelRef, setModelRef] = useState('');
  const refParts = parseModelRef(modelRef);
  // Provider whose model list to fetch: the ref's when known, the first when the ref is empty, null for a gone one.
  const listProvider = refParts
    ? (providers.some((p) => p.id === refParts.provider) ? refParts.provider : null)
    : (providers[0]?.id ?? null);
  // The picker's model list: one query interned per provider (a null key is
  // idle), so `data` is either that provider's own or absent — which is exactly
  // what the old hook's `forProvider` staleness gate existed to guarantee.
  const modelList = useQuery(api.providers.models, listProvider ? [listProvider] : null);
  const { ids: models, vision: visionModels } = modelList.data ?? NO_MODELS;
  const [current, setCurrent] = useState<string | null>(null);

  // Per-session composer draft: keyed by session id (no session → null key,
  // which disables persistence — see useLocalStorage).
  const input = useLocalStorage(current ? inputKey(current) : null, '');
  const [newCwd, setNewCwd] = useState('');
  // Reasoning effort for the next call: client state like the model, default
  // 'medium', pre-filled from the open session on select().
  const [effort, setEffort] = useState('medium');

  // The id we last wrote into the hash — our own hashchange echo is a no-op; only external navigation acts on it.
  const hashIdRef = useRef<string | null>(null);
  // The session whose detail prefilled the picker + new-session cwd: an
  // in-view reload (a `refresh` event) must not re-prefill — that would
  // overwrite the user's mid-view picker choices.
  const prefilledRef = useRef<string | null>(null);

  // Deselect: drop the hash (pushState, so back re-opens it) and clear the view
  // (the view effect runs on current=null). Hash writes go through here, so a
  // failed select never leaves a dead link.
  const closeSession = () => {
    hashIdRef.current = null;
    prefilledRef.current = null;
    if (location.hash) history.pushState(null, '', location.pathname + location.search);
    setCurrent(null);
  };

  // Prefill from the open session's detail — cwd always, model/effort only on
  // the first load per session (see prefilledRef).
  const onLoaded = (d) => {
    setNewCwd(d.cwd);
    if (prefilledRef.current !== d.id) {
      prefilledRef.current = d.id;
      setModelRef(d.model ?? ''); // pre-fill the picker (an empty ref takes the first model once a list loads)
      setEffort(d.reasoning_effort ?? 'medium');
    }
  };

  // The view hook reports a vanished session (a 404 on its detail) by id; that
  // 404 can land after we already moved on — a delete selects its successor in
  // the same tick — so act only while the selection still owns the id.
  const onViewGone = (id, message) => {
    if (id !== hashIdRef.current) return;
    flashMsg(message);
    closeSession();
  };
  const { view, patch } = useSessionView(current, { onFlash: flashMsg, onLoaded, onDeselect: onViewGone });
  const { attachments, set: setAttachments, addFiles, removeAttachment } = useAttachments(flashMsg);
  // md breakpoint: >= it the sidebar is in-flow; below it, an overlay drawer (auto-collapsed by default).
  const isWide = useMediaQuery('(min-width: 768px)');
  const [sideOpen, setSideOpen] = useState(isWide);
  // /sessions returns archived included; hiding them is a UI choice, off by
  // default, flipped by the sidebar toggle. Not persisted.
  const [showArchived, setShowArchived] = useState(false);
  // Group the sidebar by project (cwd); transient view state, not persisted.
  const [grouped, setGrouped] = useState(true);
  // Open project groups — the single source of truth for sidebar openness.
  // Seeded by the selection (below) and otherwise pure user intent: the set
  // always reproduces what's on screen. Transient, never persisted.
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const toggleGroup = (cwd: string) => setOpenGroups((prev) => {
    const next = new Set(prev);
    if (next.has(cwd)) next.delete(cwd); else next.add(cwd);
    return next;
  });
  const collapseAll = () => setOpenGroups(new Set());

  // Selecting a session opens its group — once per selection (the ref
  // remembers the last seeded id), so folding the group afterwards is user
  // intent that survives the 10 s list poll. The cwd comes from the session
  // list, so this fires when the list lands rather than on selection:
  // create/fork select before the refreshed list is in.
  const seededRef = useRef<string | null>(null);
  useEffect(() => {
    if (!current) { seededRef.current = null; return; }
    if (seededRef.current === current) return;
    const cwd = sessions.find((s) => s.id === current)?.cwd;
    if (!cwd) return;
    seededRef.current = current;
    setOpenGroups((prev) => prev.has(cwd) ? prev : new Set(prev).add(cwd));
  }, [current, sessions]);

  // Pre-fill an *empty* ref with the first model (a set ref — even a stale one
  // — is the truth and is never rewritten). A list that is still loading is
  // empty, so a pending provider switch can never prefill the previous one.
  useEffect(() => {
    if (!modelRef && models.length) setModelRef(`${listProvider}:${models[0]}`);
  }, [models, modelRef, listProvider]);

  // Image attachments only make sense for vision-capable models; an uncheckable ref (bad, gone, unlisted) counts as capable.
  const isVisionCapable = (ref: string) => {
    const parts = parseModelRef(ref);
    if (!parts || parts.provider !== listProvider) return true;
    return !models.includes(parts.model) || visionModels.has(parts.model);
  };

  // Keep the drawer from covering the viewport when the window shrinks below the md breakpoint (resize / rotate).
  useEffect(() => { if (!isWide) setSideOpen(false); }, [isWide]);

  useEffect(() => {
    document.title = view?.cwd ? `${sessionTitle(view)} · Clown-Circus` : 'Clown-Circus';
  }, [view?.cwd, view?.title]);

  // Mirror the theme into <meta name=theme-color> (the mobile status-bar tint).
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme] ?? THEME_COLOR.dark);
  }, [theme]);

  // The session-list poll: SSE covers only the open view, so this is what keeps
  // background sessions honest (finished run, error, archived elsewhere).
  useEffect(() => {
    const t = setInterval(() => invalidate(api.sessions.list), 10_000);
    return () => clearInterval(t);
  }, []);

  // SSE events carry transcript + status, not meta — mirror the open session's
  // title from the polled list into the view (the header + tab title read it).
  useEffect(() => {
    const s = current ? sessions.find((x) => x.id === current) : null;
    if (s && view?.title !== s.title) patch({ title: s.title });
  }, [sessions, current, view?.title]);

  // Select: the view hook owns the detail fetch + stream lifecycle — this is
  // just the hash write, the state flip, the drawer collapse, and the list refresh.
  const select = (id: string) => {
    if (!isWide) setSideOpen(false); // on mobile, a tap on a session reveals the chat
    hashIdRef.current = id;
    if (location.hash !== `#/session/${id}`) location.hash = `#/session/${id}`;
    setCurrent(id);
    invalidate(api.sessions.list);
  };

  // Create from the sidebar modal's cwd; resolves to whether it succeeded —
  // the modal closes only then (failures flash and keep it open).
  const onNew = async (cwd: string) => {
    if (current && view?.id !== current) return false;
    if (!modelRef) { flashMsg('no models available — check the LLM endpoint'); return false; }
    try {
      let s;
      try {
        s = await api.sessions.create({ cwd, model: modelRef, reasoning_effort: effort });
      } catch (err) {
        // A 404 on create means missing cwd (or a gone provider): offer to create the folder and retry.
        if (err.code !== 'not_found') throw err;
        if (!confirm(`folder ${cwd} does not exist — create it?`)) return false;
        s = await api.sessions.create({ cwd, model: modelRef, reasoning_effort: effort, create: true });
      }
      select(s.id); // select() invalidates the list
      return true;
    } catch (err) { flashMsg(err.message); return false; }
  };

  const handleAction = async (name: string, arg: string | number | null = null) => {
    if (!current) return;
    const action = ACTIONS[name];
    if (!action) return;
    try {
      const r = await action(current, name === 'trim' ? arg : undefined);
      if (name === 'undo') {
        // The `remove` SSE event strips the transcript — only this side effect
        // lands here: restore the popped user message into the composer.
        if (r?.undone) input.value = r.undone;
      } else if (name === 'archive' || name === 'unarchive') {
        // metadata-only flag: reflect it in the open view, refresh the list.
        patch({ archived: r.archived });
        invalidate(api.sessions.list);
      } else if (name === 'fork') {
        // fork: the server returns the new session; jump to it so the branch continues (the source stays open).
        select(r.id);
      } else {
        // everything else (undo-turn, retry, retry-turn, init, compact, clear,
        // trim): the stream updates the view (clear/trim's `refresh` event
        // refetches the detail); refresh the list.
        invalidate(api.sessions.list);
      }
    } catch (err) { flashMsg(err.message); }
  };

  // Composer slash-commands, parsed before the message path so a command
  // always dispatches — including the implicit-stop commands that must work
  // mid-run. /trim takes an optional `<turns>`; bad/unknown commands flash and keep the text.
  const runCommand = ({ name, arg }) => {
    if (name === 'trim') {
      const n = arg === '' ? TRIM_KEEP_DEFAULT : Number(arg);
      if (!Number.isInteger(n) || n < 0) { flashMsg(`usage: /trim [turns] — keep the last n (default ${TRIM_KEEP_DEFAULT})`); return; }
      input.value = ''; void handleAction('trim', n); return;
    }
    // Informational: the text stays in the composer (like /trim usage).
    if (name === 'help') { flashMsg(`commands: ${SLASH_COMMANDS.filter((c) => c.name !== 'help').map((c) => `/${c.name}`).join(' ')}`); return; }
    if (!ACTION_CMDS.has(name)) { flashMsg(`unknown command: /${name}`); return; }
    input.value = ''; void handleAction(name);
  };

  const send = async () => {
    const text = input.value.trim();
    if ((!text && !attachments.length) || !current) return;
    const parsed = parseCommand(text);
    if (parsed) { runCommand(parsed); return; }
    // A view/current mismatch means the detail is still fetching — sending now would pin the previous session's model.
    if (view?.id !== current) return;
    if (view?.status === 'running') return;
    const savedAttachments = attachments;
    input.value = '';
    setAttachments([]);
    try {
      let message;
      if (savedAttachments.length) {
        const parts = [];
        if (text) parts.push({ type: 'text', text });
        for (const a of savedAttachments) {
          const capped = await prepareImageDataURL(a.dataUrl);
          parts.push({ type: 'image_url', image_url: { url: capped } });
        }
        message = parts;
      } else {
        message = text;
      }
      if (!modelRef) { flashMsg('no models available — check the LLM endpoint'); input.value = text; setAttachments(savedAttachments); return; }
      await api.sessions.send(current, { message, model: modelRef, reasoning_effort: effort });
    } catch (err) { flashMsg(err.message); input.value = text; setAttachments(savedAttachments); }
  };

  const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };

  const stop = async () => {
    try { await api.sessions.stop(current); } catch (err) { flashMsg(err.message); }
  };

  const del = async () => {
    if (!current) return;
    if (!confirm(`delete session ${baseName(view?.cwd ?? '')}?`)) return;
    // After the delete, jump to the same-project sibling that takes its place
    // in the sidebar (list order = sidebar order), or the previous one when
    // it was the project's last; deselect when no visible sibling remains.
    const idx = sessions.findIndex((s) => s.id === current);
    const cwd = sessions[idx]?.cwd;
    const siblings = cwd ? sessions.filter((s) => s.id !== current && s.cwd === cwd && (showArchived || !s.archived)) : [];
    const next = siblings.find((s) => sessions.indexOf(s) > idx) ?? siblings[siblings.length - 1] ?? null;
    try {
      await api.sessions.delete(current);
      try { localStorage.removeItem(inputKey(current)); } catch {}
      if (next) select(next.id); else { closeSession(); invalidate(api.sessions.list); }
    } catch (err) { flashMsg(err.message); }
  };

  // Deep links: act on *external* hash changes (back/forward, a pasted link) — our own writes are skipped via hashIdRef.
  useEffect(() => {
    const onHash = () => {
      const id = parseHash();
      if (id === hashIdRef.current) return; // echo of our own write
      if (id) select(id);
      else if (hashIdRef.current !== null) closeSession();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // On load, restore the session the URL points at once the list is known; a stale link is dropped from the URL.
  useEffect(() => {
    if (current || !sessions.length) return;
    const id = parseHash();
    if (!id) return;
    if (sessions.some((s) => s.id === id)) select(id);
    else { hashIdRef.current = null; history.replaceState(null, '', location.pathname + location.search); }
  }, [sessions, current]);

  return (
    <div class="h-dvh flex flex-col">
      <Header sideOpen={sideOpen}
              onSideToggle={() => setSideOpen((o) => !o)}
              view={view} onAction={handleAction} onDel={del} onClose={closeSession}
              value={modelRef}
              onChange={setModelRef}
              effort={effort} onEffortChange={setEffort} />
      <div class="flex-1 flex min-h-0">
        {sideOpen ? (
          // mobile (<md): fixed overlay drawer + backdrop; desktop (>=md):
          // display:contents wrapper, so the <aside> joins the flex row in-flow.
          <div class="fixed inset-0 z-40 flex md:contents">
            <Sidebar class="w-[280px] max-w-[85vw] md:max-w-none min-w-[220px] border-r border-hairline flex flex-col material shadow-xl md:shadow-none"
                     current={current}
                     onNew={onNew} onSelect={select} newCwd={newCwd} setNewCwd={setNewCwd}
                     showArchived={showArchived} onToggleArchived={() => setShowArchived((v) => !v)}
                     grouped={grouped} onToggleGrouped={() => setGrouped((v) => !v)}
                     openGroups={openGroups} onToggleGroup={toggleGroup} onCollapseAll={collapseAll} />
            <div class="flex-1 bg-black/50 md:hidden" onClick={() => setSideOpen(false)}></div>
          </div>
        ) : null}
        <Main view={view} onSelect={select}
              input={input}
              attachments={attachments} onAddFiles={addFiles} onRemoveAttachment={removeAttachment}
              visionCapable={isVisionCapable(view?.model ?? '')}
              onSend={send} onStop={stop} onKey={onKey} />
      </div>
    </div>
  );
};

render(<App />, document.getElementById('root')!);
