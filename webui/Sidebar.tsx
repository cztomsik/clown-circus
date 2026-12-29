import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import { baseName, sessionTitle, timeAgo, timeAgoShort } from './util';
import { IconBtn, StatusDot } from './primitives';
import { IcChevronDown, IcCheckSm, IcCollapseAll, IcError, IcPlus } from './icons';
import { NewSession } from './NewSession';
import { api } from './api';
import { useQuery } from '@cztomsik/preact-utils';

// A group's worst status, for the folded header dot — error outranks running;
// idle/stopped are unremarkable and get no dot. Lets a folded group advertise
// a failed (or running) session without expanding it.
const groupStatus = (ss) =>
  ss.some((s) => s.status === 'error') ? 'error'
  : ss.some((s) => s.status === 'running') ? 'running'
  : null;

// ── row geometry ─────────────────────────────────────────────────────────
// A group header starts its label at 24px (pl-2 + 10px chevron + 6px gap), so
// rows nested inside one are pushed past that and marked by a guide sitting
// exactly under the header's chevron. Grouping is only ever one level deep,
// hence the two fixed values instead of a depth scale. Strings, not numbers:
// Preact 11 dropped the automatic px suffixing (compat-only), so a unitless
// value would be ignored by the browser.
const GUIDE_X = '13px';
const PAD = '10px';
const NESTED_PAD = '32px';

// ── session row ──────────────────────────────────────────────────────────
// One-line row: title (truncated) + right slot — the accent pulse while a run
// is in flight, else a compact ago (red when the session errored, so a failed
// run reads without opening it). Nested rows get the indent guide; the
// selected row gets the IDE-style accent bar. The full detail (cwd, status,
// …) lives in the hover tooltip.
const SessionItem = ({ s, nested, active, onSelect, showProject = false }) => (
  <div class={`relative h-[26px] flex items-center gap-2 pr-2.5 cursor-pointer transition-colors ${active ? 'bg-accent/15' : 'hover:bg-material2'} ${s.archived ? 'opacity-50' : ''}`}
       style={{ paddingLeft: nested ? NESTED_PAD : PAD }}
       title={`${sessionTitle(s)}\n${s.cwd} · ${s.status} · ${timeAgo(s.last_activity)} · ${s.message_count} msgs`}
       onClick={() => onSelect(s.id)}>
    {nested ? <span class="absolute top-0 bottom-0 w-px bg-hairline" style={{ left: GUIDE_X }}></span> : null}
    {active ? <span class="absolute left-0 top-0 bottom-0 w-[2px] bg-accent"></span> : null}
    <span class={`min-w-0 truncate text-[.8rem] ${active ? 'text-ink font-semibold' : 'text-dim'}`}>{sessionTitle(s)}</span>
    {showProject ? <span class="flex-none max-w-[40%] truncate text-[.7rem] text-text3">{baseName(s.cwd)}</span> : null}
    <span class="ml-auto pl-2 flex-none flex items-center">
      {s.status === 'running'
        ? <StatusDot status="running" size="w-[7px] h-[7px]" title="running" />
        : <span class={`text-[.68rem] tabular-nums ${s.status === 'error' ? 'text-err' : 'text-text3'}`}>{timeAgoShort(s.last_activity)}</span>}
    </span>
  </div>
);

// ── group row ────────────────────────────────────────────────────────────
// Chevron + name + (folded only) the group's worst status and its session
// count. Openness is pure user intent — the app's openGroups set, the single
// source of truth. Selecting a session seeds its group open, but any group
// folds freely afterwards, including that one.
const FolderItem = ({ name, cwd, open, status, count, onToggle }) => (
  <button type="button" title={cwd}
          class="w-full h-[26px] flex items-center gap-1.5 pr-2.5 pl-2 text-left transition-colors hover:bg-material2 cursor-pointer"
          onClick={onToggle}>
    <span class={`flex-none text-text3 transition-transform duration-150 ${open ? '' : '-rotate-90'}`}><IcChevronDown /></span>
    <span class="truncate text-[.76rem] font-semibold text-dim">{name}</span>
    {!open ? (
      <span class="ml-auto flex items-center gap-1.5 flex-none">
        {status ? <StatusDot status={status} size="w-[6px] h-[6px]" title={status} /> : null}
        <span class="text-[.68rem] text-text3 tabular-nums">{count}</span>
      </span>
    ) : null}
  </button>
);

// ── session list ─────────────────────────────────────────────────────────
// Grouped: one-level grouping — each cwd is its own group
// (baseName header), groups alphabetical by name, no path nesting. A group is
// open exactly when its cwd is in the app's openGroups set — the single
// source of truth; nothing here derives openness from the selection. Flat:
// one list, project column on. Sessions keep the server's order (creation
// order) — rows never jump on activity.
const SessionList = ({ sessions, current, onSelect, showArchived, grouped, openGroups, onToggleGroup }) => {
  const visible = sessions.filter((s) => !s.archived);
  const archived = showArchived ? sessions.filter((s) => s.archived) : [];
  const groups = new Map();
  for (const s of visible) {
    if (!groups.has(s.cwd)) groups.set(s.cwd, []);
    groups.get(s.cwd).push(s);
  }
  // Alphabetical by project name; cwd breaks ties (two cwds can share a base name).
  const ordered = [...groups].sort(([a], [b]) => baseName(a).localeCompare(baseName(b)) || (a < b ? -1 : 1));

  return (
    <div class="flex-1 overflow-y-auto py-1.5">
      {grouped
        ? ordered.map(([cwd, ss]) => {
          const open = openGroups.has(cwd);
          return (
            <Fragment key={cwd}>
              <FolderItem name={baseName(cwd)} cwd={cwd} open={open}
                          status={groupStatus(ss)} count={ss.length}
                          onToggle={() => onToggleGroup(cwd)} />
              {open ? ss.map((s) => (
                <SessionItem key={s.id} s={s} nested active={s.id === current} onSelect={onSelect} />
              )) : null}
            </Fragment>
          );
        })
        : visible.map((s) => <SessionItem key={s.id} s={s} nested={false} active={s.id === current} onSelect={onSelect} showProject />)}
      {archived.length ? (
        <Fragment key="archived">
          <div class="h-[26px] flex items-center gap-1.5 pl-2 pr-2.5 text-text3">
            <span class="flex-none"><IcChevronDown /></span>
            <span class="text-[.76rem] font-semibold">archived</span>
            <span class="ml-auto text-[.68rem] text-text3 tabular-nums">{archived.length}</span>
          </div>
          {archived.map((s) => <SessionItem key={s.id} s={s} nested active={s.id === current} onSelect={onSelect} showProject={!grouped} />)}
        </Fragment>
      ) : null}
    </div>
  );
};

// ── setting row (label + checkbox — the IDE-settings idiom) ──────────────
const CheckRow = ({ label, on, onToggle }) => (
  <button type="button" title={label} aria-pressed={on} onClick={onToggle}
          class="w-full h-[26px] flex items-center gap-2.5 px-3.5 text-[.78rem] text-dim transition-colors hover:bg-material2 hover:text-ink cursor-pointer">
    <span class={`w-[13px] h-[13px] rounded-[3px] grid place-items-center flex-none transition-colors ${on ? 'bg-accent text-white' : 'border border-text3 text-transparent'}`}>
      <IcCheckSm />
    </span>
    {label}
  </button>
);

// ── sidebar ───────────────────────────────────────────────────────────────
export const Sidebar = ({ class: cls, current, onNew, onSelect, newCwd, setNewCwd,
                          showArchived, onToggleArchived, grouped, onToggleGrouped,
                          openGroups, onToggleGroup, onCollapseAll }) => {
  // The new-session modal (header `+`); the cwd input inside it binds to the
  // app-level `newCwd` so the open session's cwd still pre-fills it.
  const [showNew, setShowNew] = useState(false);
  // The shared /sessions query. Its args must stay `[]` — a filtered variant would
  // be a separate cache entry that app.tsx's 10 s poll never refreshes.
  const { data: sessions = [] } = useQuery(api.sessions.list, []);
  const errCount = sessions.filter((s) => !s.archived && s.status === 'error').length;
  // Fixed for the process, so this fetches once (same cache key as the start screen).
  const { data: cfg } = useQuery(api.config.get, []);

  return (
    <aside class={cls}>
      {/* Header row: the label follows the grouping (Projects/Sessions); the
          collapse-all folds every group, `+` opens the new-session modal. */}
      <div class="flex items-center gap-1.5 pl-3.5 pr-2 pt-3 pb-1">
        <span class="text-[.66rem] font-bold tracking-[.06em] uppercase text-text3">
          {grouped ? 'Projects' : 'Sessions'}
        </span>
        <span class="ml-auto flex items-center">
          {grouped ? (
            <IconBtn class="w-[26px] h-[26px]" title="Collapse all groups" onClick={onCollapseAll}>
              <IcCollapseAll />
            </IconBtn>
          ) : null}
          <IconBtn class="w-[26px] h-[26px]" title="New session" onClick={() => setShowNew(true)}>
            <IcPlus />
          </IconBtn>
        </span>
      </div>

      <NewSession open={showNew} onClose={() => setShowNew(false)}
                  cwd={newCwd} setCwd={setNewCwd} onNew={onNew} />

      {/* Session list */}
      <SessionList sessions={sessions} current={current} onSelect={onSelect} showArchived={showArchived}
                   grouped={grouped} openGroups={openGroups} onToggleGroup={onToggleGroup} />

      {/* Setting checkboxes + status line */}
      <div class="border-t border-hairline">
        <CheckRow label="Group by project" on={grouped} onToggle={onToggleGrouped} />
        <CheckRow label="Show archived" on={showArchived} onToggle={onToggleArchived} />
      </div>
      <div class="flex items-center gap-2 px-3.5 py-2 border-t border-hairline">
        <span class="w-[18px] h-[18px] rounded grid place-items-center text-white text-[.62rem] font-semibold flex-none"
              style={{ background: 'linear-gradient(145deg, #ff9f0a, #ff375f)' }}>L</span>
        {/* The real bind address; operator-chosen, so it truncates rather than pushing the counts out */}
        <span class="min-w-0 truncate text-[.76rem] text-dim" title={cfg ? `clown home ${cfg.home}` : undefined}>
          {cfg ? `${cfg.host}:${cfg.port}` : 'localhost'}
        </span>
        <span class="ml-auto flex-none flex items-center gap-2 text-[.68rem] text-text3">
          {errCount ? <span class="flex items-center gap-1 text-err" title={`${errCount} errored session${errCount > 1 ? 's' : ''}`}><IcError />{errCount}</span> : null}
          <span>{sessions.filter((s) => !s.archived).length} sessions</span>
        </span>
      </div>
    </aside>
  );
};
