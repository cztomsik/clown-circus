import { IconBtn, Menu, StatusDot } from './primitives';
import { ModelSelect } from './ModelSelect';
import { fmtTokens, sessionTitle, vscodeUri } from './util';
import { IcHamburger, IcDots, IcSun, IcMoon, IcCode, IcArchive, IcTrash, IcX } from './icons';

// The ⋮ dropdown: session-level actions only — conversation manipulation
// (retry, undo, clear, …) is composer-only as slash commands.
const menuItems = (view) => view ? [
  { key: 'open-vscode', label: 'Open in VS Code', icon: IcCode, title: 'open the session working directory in VS Code (vscode:// URI)' },
  { key: view.archived ? 'unarchive' : 'archive',
    label: view.archived ? 'Unarchive' : 'Archive', icon: IcArchive,
    title: view.archived ? 'restore to the default session list' : 'hide from the default session list (kept for later)' },
  { key: 'delete', label: 'Delete session', icon: IcTrash, title: 'delete this session', danger: true, rule: true },
] : [];

export const Header = ({ cfg, theme, sideOpen, onSideToggle, onThemeToggle, view, onAction, onDel, onClose,
                   modelRef, providers, onPick, effort, onEffortChange, sessions, onProvidersChanged }) => {
  const run = (key) => {
    if (key === 'open-vscode') {
      const uri = vscodeUri(view.cwd);
      if (uri) window.open(uri);
      return;
    }
    if (key === 'delete') { onDel(); return; }
    onAction(key);
  };

  return (
    <header class="material relative z-30 flex items-center gap-2.5 px-3.5 h-[50px] border-b border-hairline flex-none">
      {/* Left: hamburger + brand (desktop only — hidden below the md
          breakpoint to leave the narrow header room for the title) + session.
          The left side takes the remaining width so the title truncates
          (flex-1) instead of collapsing to nothing when the right-hand
          controls crowd it out on narrow screens. */}
      <div class="flex flex-1 items-center gap-2.5 min-w-0">
        <IconBtn title="toggle sidebar" aria-label="toggle sidebar" aria-pressed={sideOpen}
                 onClick={onSideToggle}><IcHamburger /></IconBtn>
        <span class="text-[.9rem] font-semibold tracking-[-.01em] whitespace-nowrap hidden md:block text-ink">Clown-Circus</span>

        <div class="w-px h-[22px] bg-hairline flex-none"></div>

        {view
          ? (<span class="flex flex-1 items-center gap-2 min-w-0">
            <StatusDot status={view.status} size="w-[7px] h-[7px]" title={view.status ?? 'idle'} />
            <span title={view.cwd ?? ''} class="flex-1 min-w-0 text-dim text-[.82rem] whitespace-nowrap overflow-hidden text-ellipsis">{sessionTitle(view)}</span>
            {view.tokens ? <span title="total tokens in the last LLM response" class="hidden sm:block text-text3 text-[.7rem] whitespace-nowrap flex-none">{fmtTokens(view.tokens)} tok</span> : null}
            <IconBtn title="close session (back to the start screen)" aria-label="close session" onClick={onClose}><IcX /></IconBtn>
          </span>)
          : <span class="flex-1 text-dim text-xs min-w-0 truncate">{cfg}</span>}
      </div>

      {/* Right: model picker (incl. provider management) + ⋮ + theme */}
      <div class="flex items-center gap-[7px] flex-none">
        {/* Model picker (model ref + provider cards with test/edit/delete +
            model list + reasoning effort — one modal, one header button) */}
        <ModelSelect providers={providers} modelRef={modelRef} effort={effort}
                     onPick={onPick} onPickEffort={onEffortChange}
                     sessions={sessions} onChanged={onProvidersChanged} />

        {/* Session actions (⋮) — only when a session is open */}
        {view ? (
          <Menu trigger={<IcDots />} title="session actions" ariaLabel="session actions"
                heading="Session" items={menuItems(view)} resetKey={view.id} onSelect={run} />
        ) : null}

        {/* Theme toggle */}
        <IconBtn title={theme === 'dark' ? 'switch to the light theme' : 'switch to the dark theme'} aria-label="toggle theme"
                 onClick={onThemeToggle}>
          {theme === 'dark' ? <IcSun /> : <IcMoon />}
        </IconBtn>
      </div>
    </header>
  );
};
