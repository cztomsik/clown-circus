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

const inputKey = (id) => `clown-circus-input-${id}`;
const THEME_COLOR: Record<string, string> = { dark: '#1c1c1e', light: '#f4f4f6' };
const parseHash = () => location.hash.match(/^#\/session\/(.+)$/)?.[1] ?? null;
const TRIM_KEEP_DEFAULT = 5;
const ACTIONS = {
  'undo': api.sessions.undo, 'undo-turn': api.sessions.undoTurn,
  'retry': api.sessions.retry, 'retry-turn': api.sessions.retryTurn,
  'init': api.sessions.init, 'compact': api.sessions.compact,
  'clear': api.sessions.clear, 'trim': api.sessions.trim,
  'fork': api.sessions.fork, 'archive': api.sessions.archive,
  'unarchive': api.sessions.unarchive,
};
const ACTION_CMDS = new Set(['undo', 'undo-turn', 'retry', 'retry-turn', 'init', 'compact', 'clear', 'fork']);

const App = () => {
  const { flashMsg } = useFlash();
  const { theme } = useTheme();
  const { data: sessions = [] } = useQuery(api.sessions.list, []);
  const { data: providers = [] } = useQuery(api.providers.list, []);
  const [modelRef, setModelRef] = useState('');
  const refParts = parseModelRef(modelRef);
  const listProvider = refParts
    ? (providers.some((p) => p.id === refParts.provider) ? refParts.provider : null)
    : (providers[0]?.id ?? null);
  const modelList = useQuery(api.providers.models, listProvider ? [listProvider] : null);
  const { ids: models, vision: visionModels } = modelList.data ?? NO_MODELS;
  const [current, setCurrent] = useState<string | null>(null);

  const input = useLocalStorage(current ? inputKey(current) : null, '');
  const [newCwd, setNewCwd] = useState('');
  const [effort, setEffort] = useState('medium');

  const hashIdRef = useRef<string | null>(null);
  const prefilledRef = useRef<string | null>(null);

  const closeSession = () => {
    hashIdRef.current = null;
    prefilledRef.current = null;
    if (location.hash) history.pushState(null, '', location.pathname + location.search);
    setCurrent(null);
  };

  const onLoaded = (d) => {
    setNewCwd(d.cwd);
    if (prefilledRef.current !== d.id) {
      prefilledRef.current = d.id;
      setModelRef(d.model ?? ''); // pre-fill the picker (an empty ref takes the first model once a list loads)
      setEffort(d.reasoning_effort ?? 'medium');
    }
  };

  const onViewGone = (id, message) => {
    if (id !== hashIdRef.current) return;
    flashMsg(message);
    closeSession();
  };
  const { view, patch } = useSessionView(current, { onFlash: flashMsg, onLoaded, onDeselect: onViewGone });
  const { attachments, set: setAttachments, addFiles, removeAttachment } = useAttachments(flashMsg);
  const isWide = useMediaQuery('(min-width: 768px)');
  const [sideOpen, setSideOpen] = useState(isWide);
  const [showArchived, setShowArchived] = useState(false);
  const [grouped, setGrouped] = useState(true);
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const toggleGroup = (cwd: string) => setOpenGroups((prev) => {
    const next = new Set(prev);
    if (next.has(cwd)) next.delete(cwd); else next.add(cwd);
    return next;
  });
  const collapseAll = () => setOpenGroups(new Set());

  const seededRef = useRef<string | null>(null);
  useEffect(() => {
    if (!current) { seededRef.current = null; return; }
    if (seededRef.current === current) return;
    const cwd = sessions.find((s) => s.id === current)?.cwd;
    if (!cwd) return;
    seededRef.current = current;
    setOpenGroups((prev) => prev.has(cwd) ? prev : new Set(prev).add(cwd));
  }, [current, sessions]);

  useEffect(() => {
    if (!modelRef && models.length) setModelRef(`${listProvider}:${models[0]}`);
  }, [models, modelRef, listProvider]);

  const isVisionCapable = (ref: string) => {
    const parts = parseModelRef(ref);
    if (!parts || parts.provider !== listProvider) return true;
    return !models.includes(parts.model) || visionModels.has(parts.model);
  };

  useEffect(() => { if (!isWide) setSideOpen(false); }, [isWide]);

  useEffect(() => {
    document.title = view?.cwd ? `${sessionTitle(view)} · Clown-Circus` : 'Clown-Circus';
  }, [view?.cwd, view?.title]);

  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme] ?? THEME_COLOR.dark);
  }, [theme]);

  useEffect(() => {
    const t = setInterval(() => invalidate(api.sessions.list), 10_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const s = current ? sessions.find((x) => x.id === current) : null;
    if (s && view?.title !== s.title) patch({ title: s.title });
  }, [sessions, current, view?.title]);

  const select = (id: string) => {
    if (!isWide) setSideOpen(false); // on mobile, a tap on a session reveals the chat
    hashIdRef.current = id;
    if (location.hash !== `#/session/${id}`) location.hash = `#/session/${id}`;
    setCurrent(id);
    invalidate(api.sessions.list);
  };

  const onNew = async (cwd: string) => {
    if (current && view?.id !== current) return false;
    if (!modelRef) { flashMsg('no models available — check the LLM endpoint'); return false; }
    try {
      let s;
      try {
        s = await api.sessions.create({ cwd, model: modelRef, reasoning_effort: effort });
      } catch (err) {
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
        if (r?.undone) input.value = r.undone;
      } else if (name === 'archive' || name === 'unarchive') {
        patch({ archived: r.archived });
        invalidate(api.sessions.list);
      } else if (name === 'fork') {
        select(r.id);
      } else {
        invalidate(api.sessions.list);
      }
    } catch (err) { flashMsg(err.message); }
  };

  const runCommand = ({ name, arg }) => {
    if (name === 'trim') {
      const n = arg === '' ? TRIM_KEEP_DEFAULT : Number(arg);
      if (!Number.isInteger(n) || n < 0) { flashMsg(`usage: /trim [turns] — keep the last n (default ${TRIM_KEEP_DEFAULT})`); return; }
      input.value = ''; void handleAction('trim', n); return;
    }
    if (name === 'help') { flashMsg(`commands: ${SLASH_COMMANDS.filter((c) => c.name !== 'help').map((c) => `/${c.name}`).join(' ')}`); return; }
    if (!ACTION_CMDS.has(name)) { flashMsg(`unknown command: /${name}`); return; }
    input.value = ''; void handleAction(name);
  };

  const send = async () => {
    const text = input.value.trim();
    if ((!text && !attachments.length) || !current) return;
    const parsed = parseCommand(text);
    if (parsed) { runCommand(parsed); return; }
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
