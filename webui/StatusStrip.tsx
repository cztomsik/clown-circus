import { useState, useEffect } from 'preact/hooks';
import { Spinner, StatusDot } from './components';
import { todoSummary } from './util';

const fmtElapsed = (total) => {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
};

const Working = ({ elapsed, ariaHidden = false }) => (
  <span class="flex items-center gap-2.5 py-0.5 flex-none"
        aria-label={ariaHidden ? undefined : 'working'}
        aria-hidden={ariaHidden || undefined}>
    <Spinner />
    <span class="text-dim text-xs">Working</span>
    <span class="text-text3 text-xs font-mono tabular-nums">{fmtElapsed(elapsed)}</span>
  </span>
);

export const StatusStrip = ({ status, todos }) => {
  const running = status === 'running';
  const [open, setOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    setElapsed(0);
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [running]);
  const hasTodos = !!todos?.trim();
  if (!running && !hasTodos) return null;
  const { entries, tasks, done } = todoSummary(todos);
  const pending = tasks.length - done;
  const showProgress = running && tasks.length > 0 && pending > 0;
  const active = tasks.find((t) => t.inProgress)?.text;
  return (
    <div class={open && hasTodos ? 'border border-line rounded-lg overflow-hidden' : ''}>
      <div class="flex items-center gap-2.5">
        {hasTodos ? (
          <button class={open
            ? 'flex-1 min-w-0 flex items-center gap-2.5 m-[2px] px-2.5 py-1.5 text-xs text-left cursor-pointer rounded-md hover:bg-material2'
            : 'flex-1 min-w-0 flex items-center gap-2.5 px-1.5 py-1 text-xs text-dim text-left cursor-pointer rounded hover:bg-material2'}
                title={open ? 'collapse todos' : 'expand todos'}
                onClick={() => setOpen((o) => !o)}>
            {running ? <Working elapsed={elapsed} ariaHidden /> : null}
            <span class="font-medium shrink-0">Todos {tasks.length ? <span class="text-dim">{done}/{tasks.length}</span> : null}</span>
            <span class={`flex-1 min-w-0 truncate text-left ${open ? 'text-dim' : ''}`}>{active ? `— ${active}` : ''}</span>
            {showProgress
              ? <span role="progressbar" aria-label="todo progress" aria-valuemin={0} aria-valuemax={tasks.length} aria-valuenow={done}
                      title={`${done}/${tasks.length} todos done`}
                      class="flex-none w-16 h-1 rounded-full bg-line overflow-hidden">
                  <span class="block h-full bg-accent" style={{ width: `${(done / tasks.length) * 100}%` }} />
                </span>
              : (status === 'stopped' || status === 'error')
                ? <StatusDot status={status} title={status} />
                : null}
          </button>
        ) : running ? (
          <Working elapsed={elapsed} />
        ) : null}
      </div>
      {open && hasTodos ? (tasks.length
        ? (
          <ul class="list-none m-0 p-1.5 pt-0.5 text-xs max-h-64 overflow-y-auto">
            {entries.map((e, i) => (
              <li key={i} class={e.done !== undefined
                ? e.done ? 'text-dim line-through'
                : e.inProgress ? 'text-accent font-medium'
                : ''
                : 'text-dim'}>{e.text}</li>
            ))}
          </ul>
        )
        : <pre class="m-0 p-1.5 pt-0.5 text-xs max-h-64 overflow-y-auto whitespace-pre-wrap break-words font-mono">{todos}</pre>) : null}
    </div>
  );
};
