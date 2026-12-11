import { render } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { api } from './api';
import { baseName, parseCommand, parseModelRef, SLASH_COMMANDS, sessionTitle } from './util';
import { prepareImageDataURL } from './image';
import {
  useLocalStorage, useProviders, useModelsFor, useSessions, useSessionView, useAttachments, useFlash, useTheme,
} from './hooks';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { Main } from './Main';
import { Providers } from './Providers';

// md breakpoint: >= it the sidebar is in-flow; below it, an overlay drawer
// (auto-collapsed by default on mobile).
const isWide = () => window.matchMedia('(min-width: 768px)').matches;
// Composer-draft localStorage key per session (read/written as a
// useLocalStorage slot, removed when the session is deleted).
const inputKey = (id) => `clown-circus-input-${id}`;
// Deep link: #/session/<id>. The hash is the routing source — select() writes
// it, closing clears it, and load / browser back-forward re-derive the open
// session from it. Null when the hash names no session (the welcome state).
const parseHash = () => location.hash.match(/^#\/session\/(.+)$/)?.[1] ?? null;
// Default for /trim when no turn count is typed: how many trailing turns to
// leave untouched. A web-UI convenience — the REST endpoint needs an explicit
// `keep`.
const TRIM_KEEP_DEFAULT = 5;
// Session-action name (Header ⋮ menu keys, composer slash commands) → api
// method. Every method has shape (id, arg?) — only `trim` uses the arg.
const ACTIONS = {
  'undo': api.sessions.undo, 'undo-turn': api.sessions.undoTurn,
  'retry': api.sessions.retry, 'retry-turn': api.sessions.retryTurn,
  'init': api.sessions.init, 'compact': api.sessions.compact,
  'clear': api.sessions.clear, 'trim': api.sessions.trim,
  'fork': api.sessions.fork, 'archive': api.sessions.archive,
  'unarchive': api.sessions.unarchive,
};
// The ACTIONS keys the composer dispatches (archive/unarchive are ⋮-menu
// only) — they all share runCommand's plain-dispatch path.
const ACTION_CMDS = new Set(['undo', 'undo-turn', 'retry', 'retry-turn', 'init', 'compact', 'clear', 'fork']);

// ── root component: wires the hooks, keeps cross-cutting orchestration ─────
const App = () => {
  const { flash, flashMsg } = useFlash();
  const { theme, toggleTheme } = useTheme();
  const { sessions, refresh } = useSessions();
  const { providers, refresh: refreshProviders } = useProviders();
  // Model ref ("<provider>:<model>") the next send/create runs on — one
  // string names both endpoint and model (no server-side default). Pre-filled
  // from the open session's pin (select()); an empty ref takes the first
  // model once a list loads.
  const [modelRef, setModelRef] = useState('');
  const refParts = parseModelRef(modelRef);
  // Provider whose model list to fetch: the ref's, when known; the first one
  // when the ref is empty (prefill); null for a gone provider.
  const listProvider = refParts
    ? (providers.some((p) => p.id === refParts.provider) ? refParts.provider : null)
    : (providers[0]?.id ?? null);
  const { ids: models, vision: visionModels, forProvider } = useModelsFor(listProvider);
  const [current, setCurrent] = useState(null);
  const { view, setView, patch, clear } = useSessionView(current, { refresh, onFlash: flashMsg });
  const { attachments, set: setAttachments, addFiles, removeAttachment } = useAttachments(flashMsg);

  // Per-session composer draft: keyed by session id, so switching back and
  // forth keeps each session's half-typed message. No session open → null
  // key, which disables persistence (see useLocalStorage).
  const [input, setInput] = useLocalStorage(current ? inputKey(current) : null, '');
  const [newCwd, setNewCwd] = useState('');
  // Reasoning effort sent with the next model call: pure client state (like
  // the model), defaulting to 'medium' and pre-filled from the open session's
  // last-used value on select().
  const [effort, setEffort] = useState('medium');
  // The providers management modal (header plug button).
  const [showProviders, setShowProviders] = useState(false);
  const [sideOpen, setSideOpen] = useState(isWide);
  // Archived sessions are fetched (see useSessions) but hidden by default; the
  // sidebar toggle flips this. Not persisted.
  const [showArchived, setShowArchived] = useState(false);
  // Group the sidebar by project (cwd); persisted (see useLocalStorage).
  const [grouped, setGrouped] = useLocalStorage('clown-circus-grouped', true);
  // Cwds of the folded project groups (only meaningful when `grouped`);
  // persisted so the sidebar stays folded the way you left it.
  const [collapsed, setCollapsed] = useLocalStorage('clown-circus-collapsed', []);
  const toggleGroup = (cwd) =>
    setCollapsed((c) => (c.includes(cwd) ? c.filter((x) => x !== cwd) : [...c, cwd]));

  // Pre-fill an *empty* ref with the first provider's first model. A set ref
  // — even a stale one — is the truth for what the session runs and is never
  // rewritten. Gated on `forProvider`: while a switch is in flight the loaded
  // list is still the previous provider's.
  useEffect(() => {
    if (forProvider !== listProvider) return;
    if (!modelRef && models.length) setModelRef(`${listProvider}:${models[0]}`);
  }, [models, modelRef, forProvider, listProvider]);

  // Image attachments only make sense for vision-capable models; a ref we
  // can't check (unparseable, gone provider, unlisted model) counts as capable.
  const isVisionCapable = (ref) => {
    const parts = parseModelRef(ref);
    if (!parts || forProvider !== parts.provider) return true;
    return !models.includes(parts.model) || visionModels.has(parts.model);
  };

  // The /config summary (home dir) shown in the header when no session is
  // open — a one-shot status line, so it stays here rather than in a hook.
  const [cfg, setCfg] = useState('loading…');
  useEffect(() => {
    (async () => {
      try { const c = await api.config.get(); setCfg(`home: ${c.home}`); }
      catch { setCfg(''); }
    })();
  }, []);

  // Keep the drawer from covering the viewport when the window shrinks below
  // the md breakpoint (resize / rotate to portrait).
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e) => { if (!e.matches) setSideOpen(false); };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    document.title = view?.cwd ? `${sessionTitle(view)} · Clown-Circus` : 'Clown-Circus';
  }, [view?.cwd, view?.title]);

  // SSE events carry transcript + status, not meta — so a title set by the
  // first send only reaches the list poll. Mirror the open session's title
  // from the polled list into the view (the header + tab title read it).
  useEffect(() => {
    const s = current ? sessions.find((x) => x.id === current) : null;
    if (s && view?.title !== s.title) patch({ title: s.title });
  }, [sessions, current, view?.title]);

  // The open session is always visible: selecting it unfolds its project
  // group (the session is already in the polled list on every select path).
  useEffect(() => {
    if (!current) return;
    const s = sessions.find((x) => x.id === current);
    if (s) setCollapsed((c) => (c.includes(s.cwd) ? c.filter((x) => x !== s.cwd) : c));
  }, [current]);

  // The id we last wrote into the hash — our own hashchange echo must be a
  // no-op, only external navigation (back/forward/pasted link) acts on it.
  const hashIdRef = useRef(null);

  // Deselect the open session: clear the view and drop the hash (pushState, so
  // browser back re-opens the session). The hash write goes through here too,
  // so a failed select never leaves a dead link behind.
  const closeSession = () => {
    hashIdRef.current = null;
    if (location.hash) history.pushState(null, '', location.pathname + location.search);
    setCurrent(null);
    clear();
  };

  const select = async (id) => {
    if (!isWide()) setSideOpen(false); // on mobile, a tap on a session reveals the chat
    hashIdRef.current = id;
    if (location.hash !== `#/session/${id}`) location.hash = `#/session/${id}`;
    setCurrent(id);
    refresh();
    try {
      const d = await api.sessions.get(id);
      setView({
        id: d.id ?? id, cwd: d.cwd, model: d.model, status: d.status, last_error: d.last_error,
        messages: d.messages, tokens: d.total_tokens,
        archived: d.archived, title: d.title,
      });
      setNewCwd(d.cwd);
      setModelRef(d.model ?? ''); // pre-fill the picker (an empty ref takes the first model once a list loads)
      setEffort(d.reasoning_effort ?? 'medium');
    } catch (err) {
      flashMsg(err.message);
      closeSession();
    }
  };

  const onNew = async (cwd) => {
    if (current && view?.id !== current) return;
    if (!modelRef) { flashMsg('no models available — check the LLM endpoint'); return; }
    try {
      let s;
      try {
        s = await api.sessions.create({ cwd, model: modelRef, reasoning_effort: effort });
      } catch (err) {
        // A 404 on create means missing cwd (or a gone provider): offer to create the folder and retry.
        if (err.code !== 'not_found') throw err;
        if (!confirm(`folder ${cwd} does not exist — create it?`)) return;
        s = await api.sessions.create({ cwd, model: modelRef, reasoning_effort: effort, create: true });
      }
      await refresh();
      await select(s.id);
    } catch (err) { flashMsg(err.message); }
  };

  const handleAction = async (name, arg = null) => {
    if (!current) return;
    const action = ACTIONS[name];
    if (!action) return;
    try {
      const r = await action(current, name === 'trim' ? arg : undefined);
      if (name === 'undo') {
        // The `remove` SSE event strips the transcript — only the side
        // effect lands here: the popped user message is restored into the
        // composer so it can be edited and re-sent.
        if (r?.undone) setInput(r.undone);
      } else if (name === 'clear' || name === 'trim') {
        // full-replace (`history`) edits: re-fetch the detail and re-render.
        const d = await api.sessions.get(current);
        patch({ status: d.status, last_error: d.last_error, messages: d.messages, tokens: d.total_tokens, title: d.title });
      } else if (name === 'archive' || name === 'unarchive') {
        // metadata-only flag: reflect it in the open view, refresh the list.
        patch({ archived: r.archived });
        refresh();
      } else if (name === 'fork') {
        // fork: the server returns the new session; jump to it so the branch
        // continues immediately (the source stays open in the sidebar).
        await select(r.id);
      } else {
        // everything else (undo-turn, retry, retry-turn, init, compact):
        // SSE events update the view; refresh the list.
        refresh();
      }
    } catch (err) { flashMsg(err.message); }
  };

  // Composer slash-commands (e.g. /retry). Parsed before the message path so a
  // command always dispatches — including /stop and the implicit-stop commands
  // (/undo, /undo-turn, /clear, /trim) that must work while a run is in
  // flight. Each
  // delegates to the existing handlers, so there's no new endpoint. /trim takes
  // an optional numeric `<turns>` arg; with no arg it keeps the last
  // TRIM_KEEP_DEFAULT. A non-numeric/negative arg flashes usage and keeps the
  // text; unknown commands keep the text so it can be edited.
  const runCommand = ({ name, arg }) => {
    if (name === 'stop') { setInput(''); void stop(); return; }
    if (name === 'trim') {
      const n = arg === '' ? TRIM_KEEP_DEFAULT : Number(arg);
      if (!Number.isInteger(n) || n < 0) { flashMsg(`usage: /trim [turns] — keep the last n (default ${TRIM_KEEP_DEFAULT})`); return; }
      setInput(''); void handleAction('trim', n); return;
    }
    // Informational: the text stays in the composer (like /trim usage).
    if (name === 'help') { flashMsg(`commands: ${SLASH_COMMANDS.filter((c) => c.name !== 'help').map((c) => `/${c.name}`).join(' ')}`); return; }
    if (!ACTION_CMDS.has(name)) { flashMsg(`unknown command: /${name}`); return; }
    setInput(''); void handleAction(name);
  };

  const send = async () => {
    const text = input.trim();
    if ((!text && !attachments.length) || !current) return;
    const parsed = parseCommand(text);
    if (parsed) { runCommand(parsed); return; }
    // A view/current mismatch means this session's detail is still fetching —
    // sending now would pin it to the previous session's model values.
    if (view?.id !== current) return;
    if (view?.status === 'running') return;
    const savedAttachments = attachments;
    setInput('');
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
      if (!modelRef) { flashMsg('no models available — check the LLM endpoint'); setInput(text); setAttachments(savedAttachments); return; }
      await api.sessions.send(current, { message, model: modelRef, reasoning_effort: effort });
    } catch (err) { flashMsg(err.message); setInput(text); setAttachments(savedAttachments); }
  };

  const onKey = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };

  const stop = async () => {
    try { await api.sessions.stop(current); } catch (err) { flashMsg(err.message); }
  };

  const del = async () => {
    if (!confirm(`delete session ${baseName(view?.cwd ?? '')}?`)) return;
    try {
      await api.sessions.delete(current);
      try { localStorage.removeItem(inputKey(current)); } catch {}
      closeSession();
      await refresh();
    } catch (err) { flashMsg(err.message); }
  };

  // Deep links: act on *external* hash changes (browser back/forward, a
  // pasted #/session/<id>) — our own writes are skipped via hashIdRef.
  useEffect(() => {
    const onHash = () => {
      const id = parseHash();
      if (id === hashIdRef.current) return; // echo of our own write
      if (id) void select(id);
      else if (hashIdRef.current !== null) closeSession();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // On load, restore the session the URL points at once the list is known; a
  // stale link (session already gone) is dropped from the URL, not selected.
  useEffect(() => {
    if (current || !sessions.length) return;
    const id = parseHash();
    if (!id) return;
    if (sessions.some((s) => s.id === id)) void select(id);
    else { hashIdRef.current = null; history.replaceState(null, '', location.pathname + location.search); }
  }, [sessions, current]);

  return (
    <div class="h-dvh flex flex-col">
      <Header cfg={cfg} theme={theme} sideOpen={sideOpen}
              onSideToggle={() => setSideOpen((o) => !o)} onThemeToggle={toggleTheme}
              view={view} onAction={handleAction} onDel={del} onClose={closeSession}
              modelRef={modelRef} providers={providers}
              onPick={(ref) => setModelRef(ref)}
              effort={effort} onEffortChange={setEffort}
              onOpenProviders={() => setShowProviders(true)} />
      <div class="flex-1 flex min-h-0">
        {sideOpen ? (
          // mobile (<md): fixed overlay drawer + dimmed backdrop;
          // desktop (>=md): display:contents wrapper, so the <aside>
          // joins the parent flex row as the in-flow column
          <div class="fixed inset-0 z-40 flex md:contents">
            <Sidebar cls="w-[280px] max-w-[85vw] md:max-w-none min-w-[220px] border-r border-hairline flex flex-col material shadow-xl md:shadow-none"
                     sessions={sessions} current={current}
                     onNew={onNew} onSelect={select} newCwd={newCwd} setNewCwd={setNewCwd}
                     showArchived={showArchived} onToggleArchived={() => setShowArchived((v) => !v)}
                     grouped={grouped} onToggleGrouped={() => setGrouped((v) => !v)}
                     collapsed={collapsed} onToggleGroup={toggleGroup} />
            <div class="flex-1 bg-black/50 md:hidden" onClick={() => setSideOpen(false)}></div>
          </div>
        ) : null}
        <Main view={view} flash={flash} cfg={cfg} sessions={sessions} onSelect={select}
              input={input} setInput={setInput}
              attachments={attachments} onAddFiles={addFiles} onRemoveAttachment={removeAttachment}
              visionCapable={isVisionCapable(view?.model ?? '')}
              onSend={send} onStop={stop} onKey={onKey} />
      </div>

      <Providers open={showProviders} onClose={() => setShowProviders(false)}
                 providers={providers} sessions={sessions} onChanged={refreshProviders} />
    </div>
  );
};

render(<App />, document.getElementById('root'));
