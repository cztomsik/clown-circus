import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import { baseName, sessionTitle, timeAgo, timeAgoShort } from './util';
import { IconBtn, StatusDot, Switch } from './primitives';
import { IcChevronDown, IcPlus } from './icons';
import { NewSession } from './NewSession';

// ── session list item ─────────────────────────────────────────────────
// One-line row: title (truncated) + optional project column (flat list) +
// right slot — the accent pulse while a run is in flight, else a compact ago
// (red when the session errored, so a failed run reads without opening it).
// The full detail (cwd, status, …) lives in the hover tooltip.
const SessionItem = ({ s, active, onSelect, showProject }) => (
  <div class={`mx-1 my-px px-2.5 py-[7px] rounded-lg cursor-pointer flex items-center gap-2 transition-colors ${active ? 'bg-sel' : 'hover:bg-material2'} ${s.archived ? 'opacity-50' : ''}`}
       title={`${sessionTitle(s)}\n${s.cwd} · ${s.status} · ${timeAgo(s.last_activity)} · ${s.message_count} msgs`}
       onClick={() => onSelect(s.id)}>
    <span class={`min-w-0 truncate text-[.82rem] text-ink ${active ? 'font-semibold' : ''}`}>{sessionTitle(s)}</span>
    {showProject ? <span class="flex-none max-w-[40%] truncate text-[.7rem] text-text3">{baseName(s.cwd)}</span> : null}
    <span class="ml-auto pl-2 flex-none flex items-center">
      {s.status === 'running'
        ? <StatusDot status="running" size="w-[7px] h-[7px]" title="running" />
        : <span class={`text-[.7rem] ${s.status === 'error' ? 'text-err' : 'text-text3'}`}>{timeAgoShort(s.last_activity)}</span>}
    </span>
  </div>
);

// A project's worst status, for the group header — error outranks running,
// idle/stopped are unremarkable and get no dot. Lets a folded group advertise
// a failed (or running) session without expanding it.
const groupStatus = (ss) =>
  ss.some((s) => s.status === 'error') ? 'error'
  : ss.some((s) => s.status === 'running') ? 'running'
  : null;

// ── session list (grouped by project) ─────────────────────────────────
// Accordion: the open session's project is always expanded (derived from
// `current`, so it can never be folded away), plus at most one more — the
// user-expanded `expanded` cwd. Opening that one folds the previous.
const SessionList = ({ sessions, current, onSelect, showArchived, grouped, expanded, onToggleGroup }) => {
  const visible = sessions.filter((s) => !s.archived);
  const archived = showArchived ? sessions.filter((s) => s.archived) : [];
  const activeCwd = sessions.find((s) => s.id === current)?.cwd ?? null;
  const groups = new Map();
  for (const s of visible) {
    if (!groups.has(s.cwd)) groups.set(s.cwd, []);
    groups.get(s.cwd).push(s);
  }
  // sessions arrive newest-activity-first, so groups + rows keep that order
  const items = (ss) => ss.map((s) => <SessionItem key={s.id} s={s} active={s.id === current} onSelect={onSelect} showProject={!grouped} />);
  return (
    <div class="flex-1 overflow-y-auto px-2 py-1.5">
      {grouped
        ? [...groups].map(([cwd, ss]) => {
          const isOpen = cwd === activeCwd || cwd === expanded;
          const status = groupStatus(ss);
          return (
            <Fragment key={cwd}>
              {/* collapsible group header; folded groups show the count, and a
                  status dot when the project has an errored/running session.
                  The active project can't be folded — clicking its header is a
                  no-op — and its name uses --color-ink so "where we are" reads
                  in either theme. */}
              <button class={`w-full flex items-center gap-1.5 px-2.5 pt-3 pb-1 text-[.66rem] font-bold tracking-[.06em] uppercase transition-colors ${cwd === activeCwd ? 'text-ink' : 'text-text3 hover:text-dim'}`}
                      onClick={() => { if (cwd !== activeCwd) onToggleGroup(cwd); }}>
                <span class={`transition-transform duration-150 ${isOpen ? '' : '-rotate-90'}`}><IcChevronDown /></span>
                <span class="truncate">{baseName(cwd)}</span>
                {/* folded only: an expanded group already shows each session's
                    own status, so the header dot would be redundant */}
                {!isOpen ? (
                  <span class="ml-auto flex items-center gap-1.5 flex-none">
                    {status ? <StatusDot status={status} size="w-[6px] h-[6px]" title={status} /> : null}
                    <span class="opacity-70">{ss.length}</span>
                  </span>
                ) : null}
              </button>
              {isOpen ? items(ss) : null}
            </Fragment>
          );
        })
        : items(visible)}
      {archived.length ? (
        <Fragment key="archived">
          <div class="px-2.5 pt-3 pb-1 text-[.66rem] font-bold tracking-[.06em] uppercase text-text3">archived</div>
          {archived.map((s) => <SessionItem key={s.id} s={s} active={s.id === current} onSelect={onSelect} showProject={!grouped} />)}
        </Fragment>
      ) : null}
    </div>
  );
};

// ── switch row (label + the iOS-style Switch) ─────────────────────────
const SwitchRow = ({ label, on, onToggle }) => (
  <div class="flex items-center justify-between py-[7px] text-[.82rem] text-dim">
    <span>{label}</span>
    <Switch on={on} onToggle={onToggle} label={label} />
  </div>
);

// ── sidebar ───────────────────────────────────────────────────────────
export const Sidebar = ({ class: cls, sessions, current, onNew, onSelect, newCwd, setNewCwd,
                          showArchived, onToggleArchived, grouped, onToggleGrouped,
                          expanded, onToggleGroup }) => {
  // The new-session modal (header `+`); the cwd input inside it binds to the
  // app-level `newCwd` so the open session's cwd still pre-fills it.
  const [showNew, setShowNew] = useState(false);

  return (
    <aside class={cls}>
      {/* Header row: the label follows the grouping (Projects/Sessions); `+`
          opens the new-session modal. */}
      <div class="flex items-center gap-1.5 pl-3.5 pr-2 pt-3 pb-1">
        <span class="text-[.66rem] font-bold tracking-[.06em] uppercase text-text3">
          {grouped ? 'Projects' : 'Sessions'}
        </span>
        <IconBtn class="ml-auto w-[26px] h-[26px]" title="New session" onClick={() => setShowNew(true)}>
          <IcPlus />
        </IconBtn>
      </div>

      <NewSession open={showNew} onClose={() => setShowNew(false)}
                  cwd={newCwd} setCwd={setNewCwd} onNew={onNew} />

      {/* Session list */}
      <SessionList sessions={sessions} current={current} onSelect={onSelect} showArchived={showArchived}
                   grouped={grouped} expanded={expanded} onToggleGroup={onToggleGroup} />

      {/* Toggles (iOS switches) */}
      <div class="px-4 py-2 border-t border-hairline flex flex-col gap-0.5">
        <SwitchRow label="Group by project" on={grouped} onToggle={onToggleGrouped} />
        <SwitchRow label="Show archived" on={showArchived} onToggle={onToggleArchived} />
      </div>

      {/* User bar */}
      <div class="flex items-center gap-2.5 px-4 py-3 border-t border-hairline">
        <span class="w-7 h-7 rounded-full grid place-items-center text-white text-[.74rem] font-semibold flex-none"
              style={{ background: 'linear-gradient(145deg, #ff9f0a, #ff375f)' }}>L</span>
        <div class="min-w-0">
          <div class="text-[.82rem] font-medium text-ink">localhost</div>
          <div class="text-[.7rem] text-text3">{sessions.length} sessions</div>
        </div>
      </div>
    </aside>
  );
};
