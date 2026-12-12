import { useState, useEffect } from 'preact/hooks';
import { Spinner } from './primitives';
import { todoSummary } from './util';

// Elapsed-run clock: the clock starts when `running` flips true (≈ when the UI
// observed the run start). Recomputed from Date.now() on every 1s tick, so a
// backgrounded tab's throttled interval can't drift it — only the *display*
// lags while hidden.
const fmtElapsed = (total) => {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
};

// The working segment: spinner + live elapsed clock, shown while a run is in
// flight. Inside the row's <button> when todos exist (so the whole row is the
// toggle, where it is aria-hidden — status, not part of the button's label),
// standalone otherwise.
const Working = ({ elapsed, ariaHidden = false }) => (
  <span class="flex items-center gap-2.5 py-0.5 flex-none"
        aria-label={ariaHidden ? undefined : 'working'}
        aria-hidden={ariaHidden || undefined}>
    <Spinner />
    <span class="text-dim text-xs">Working</span>
    <span class="text-text3 text-xs font-mono tabular-nums">{fmtElapsed(elapsed)}</span>
  </span>
);

// The joined status strip: the working indicator (spinner + live elapsed
// clock, shown while a run is in flight) and the live todo panel (collapsible)
// as ONE row. Rendered by `Messages` as the last item of the transcript, so
// it scrolls with the content — not pinned above the composer. Renders
// nothing while idle with no todos. The whole row is one button that toggles
// the list (collapsed by default, chevron rotates); expanded, the whole strip
// is the bordered card with the list. The todos are a user-visible markdown
// string, parsed best-effort (see todoSummary): checkbox lines render as a
// styled list (dim strikethrough = done, accent bold = in progress), any
// other lines as-is (dim); when there are no checkbox lines at all the raw
// string is shown preformatted.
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
          // The whole row is the toggle (working segment included). Inset +
          // rounded when expanded so the hover reads as a row inside the card,
          // not a full-bleed band against the border.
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
