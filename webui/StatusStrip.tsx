import { useState, useEffect } from 'preact/hooks';
import { Spinner } from './primitives';
import { todoSummary } from './util';

// Elapsed-run clock, started when `running` flips true. Recomputed from
// Date.now() every tick, so a backgrounded tab's throttled interval can't drift it.
const fmtElapsed = (total) => {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
};

// The working segment (spinner + live elapsed clock). Inside the row's <button>
// when todos exist, where it is aria-hidden — status, not part of the label.
const Working = ({ elapsed, ariaHidden = false }) => (
  <span class="flex items-center gap-2.5 py-0.5 flex-none"
        aria-label={ariaHidden ? undefined : 'working'}
        aria-hidden={ariaHidden || undefined}>
    <Spinner />
    <span class="text-dim text-xs">Working</span>
    <span class="text-text3 text-xs font-mono tabular-nums">{fmtElapsed(elapsed)}</span>
  </span>
);

// The joined status strip: the working indicator + the live todo panel as ONE
// row, rendered last in the transcript (scrolls with the content). The whole
// row toggles the list (collapsed by default); nothing renders while idle with
// no todos. Todos are the write_todos markdown, parsed best-effort (todoSummary).
export const StatusStrip = ({ running, todos }) => {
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
  const active = tasks.find((t) => t.inProgress)?.text;
  return (
    <div class={open && hasTodos ? 'border border-line rounded-lg overflow-hidden' : ''}>
      <div class="flex items-center gap-2.5">
        {hasTodos ? (
          // The whole row is the toggle; inset + rounded when expanded so the
          // hover reads as a row inside the card, not a full-bleed band.
          <button class={open
            ? 'flex-1 min-w-0 flex items-center gap-2.5 m-[2px] px-2.5 py-1.5 text-xs text-left cursor-pointer rounded-md hover:bg-material2 transition-colors'
            : 'flex-1 min-w-0 flex items-center gap-2.5 px-1.5 py-1 text-xs text-dim text-left cursor-pointer rounded hover:bg-material2 transition-colors'}
                title={open ? 'collapse todos' : 'expand todos'}
                onClick={() => setOpen((o) => !o)}>
            {running ? <Working elapsed={elapsed} ariaHidden /> : null}
            <span class="font-medium shrink-0">Todos {tasks.length ? <span class="text-dim">{done}/{tasks.length}</span> : null}</span>
            <span class={`flex-1 min-w-0 truncate text-left ${open ? 'text-dim' : ''}`}>{active ? `— ${active}` : ''}</span>
            <span class={`shrink-0 text-dim transition-transform ${open ? '' : '-rotate-90'}`}>▾</span>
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
