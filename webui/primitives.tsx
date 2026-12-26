import { createPortal } from 'preact/compat';
import { useState, useEffect } from 'preact/hooks';

// ── mini UI kit ──────────────────────────────────────────────────────────
// The app's small shared building blocks: one component per idiom, data-free.

// ── buttons ────────────────────────────────────────────────────────────
const ICON_BTN = 'w-[30px] h-[30px] rounded-lg grid place-items-center text-dim transition-colors hover:bg-material2 hover:text-ink border border-transparent flex-none cursor-pointer';

// Square ghost icon button — the default shape for every icon-only action; `class` can tweak size/colour.
export const IconBtn = ({ class: cls = '', children, ...rest }) => (
  <button type="button" class={`${ICON_BTN} ${cls}`} {...rest}>{children}</button>
);

// Gradient primary (filled) button — the one real CTA per view (the new-session modal's Create).
const PRIMARY = 'h-[34px] w-full rounded-lg text-white text-[.84rem] font-medium flex items-center justify-center gap-2 grad-accent cursor-pointer transition-[filter] hover:brightness-105';
export const PrimaryBtn = ({ class: cls = '', children, ...rest }) => (
  <button type="button" class={`${PRIMARY} ${cls}`} {...rest}>{children}</button>
);

// ── status ─────────────────────────────────────────────────────────────
// Session status dot (header + sidebar); accent pulse = a run in flight. The map lives here so both views can't drift.
const DOT: Record<string, string> = { running: 'bg-accent animate-pulse', idle: 'bg-ok', error: 'bg-err', stopped: 'bg-dim' };
export const StatusDot = ({ status, size = 'w-2 h-2', title = undefined }) => (
  <span title={title} class={`rounded-full flex-none ${DOT[status] ?? 'bg-ok'} ${size}`}></span>
);

// The CSS spinner (styles.css) — the single "in flight" glyph.
export const Spinner = ({ class: cls = '' }) => <span class={`spinner ${cls}`}></span>;

// The small bullet leading a quiet tool/reasoning line (Message.tsx); `class` can retint it.
export const Dot = ({ class: cls = 'bg-text3' }) => (
  <span class={`w-[5px] h-[5px] rounded-full ${cls} flex-none self-center opacity-85`}></span>
);

// The faint left-guided body that expands under a quiet line's summary; `class` adds per-caller spacing.
export const Guide = ({ class: cls = '', children }) => (
  <div class={`mb-1.5 ml-[7px] py-1 pl-3.5 border-l border-line/70 ${cls}`}>{children}</div>
);

export const Kbd = ({ children }) => (
  <kbd class="text-[11px] leading-none px-1 py-[1px] rounded border border-line bg-line/40 text-dim">{children}</kbd>
);

// iOS-style on/off switch (the .sw CSS in styles.css).
export const Switch = ({ on, onToggle, label = undefined }) => (
  <button type="button" title={label} class={`sw ${on ? 'on' : ''}`} aria-pressed={on} onClick={onToggle}></button>
);

// ── modal ──────────────────────────────────────────────────────────────
// Centered card over a dimmed backdrop (the model picker). Controlled — the
// parent owns `open`; Escape and a backdrop tap close too. Portaled to
// document.body: an ancestor `backdrop-filter`/`transform` (the header is
// `material`) would otherwise become the containing block for `position:fixed`
// and pin/clip the overlay.
const MODAL_CARD = 'menu-card relative w-[min(380px,calc(100vw-2rem))] max-h-[min(75vh,600px)] overflow-y-auto rounded-xl border border-line shadow-2xl';
export const Modal = ({ open, onClose, title = null, children, class: cls = MODAL_CARD }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div class="fixed inset-0 z-50 grid place-items-center p-4">
      <div class="absolute inset-0 bg-black/50" onClick={onClose}></div>
      <div class={cls}>
        {title ? <div class="text-[.62rem] font-bold tracking-[.05em] uppercase text-text3 px-4 pt-3.5 pb-2">{title}</div> : null}
        {children}
      </div>
    </div>,
    document.body
  );
};

// ── dropdown menu ──────────────────────────────────────────────────────
// Icon-triggered popover (the ⋮ menus, the slash palette). Owns its open
// state: a backdrop click, Escape, or a selection closes it; `resetKey`
// changes close it too. Items: `{ key, label, icon, title, danger?, rule? }`.
export const MENU_ITEM = 'flex items-center gap-[11px] w-full px-2.5 py-[7px] rounded-lg text-[.83rem] cursor-pointer transition-colors';
export const Menu = ({ trigger, title, ariaLabel, heading = null, items, resetKey = null, onSelect }) => {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [resetKey]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <div class="relative">
      <IconBtn title={title} aria-label={ariaLabel} aria-expanded={open}
               onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>{trigger}</IconBtn>
      {open ? (<>
        <div class="fixed inset-0 z-40" onClick={() => setOpen(false)}></div>
        <div class="menu-card absolute top-full right-0 mt-2 min-w-[220px] rounded-xl border border-line p-1 shadow-2xl z-50">
          {heading ? <div class="text-[.62rem] font-bold tracking-[.05em] uppercase text-text3 px-2.5 pt-1.5 pb-1">{heading}</div> : null}
          {items.map((a) => (
            <div key={a.key}>
              {a.rule ? <div class="h-px bg-hairline my-1.5 mx-1.5"></div> : null}
              <button title={a.title}
                      class={`${MENU_ITEM} ${a.danger ? 'text-err hover:bg-err/10' : 'text-ink hover:bg-material2'}`}
                      onClick={() => { setOpen(false); onSelect(a.key); }}>
                <span class={`w-[17px] grid place-items-center flex-none ${a.danger ? 'text-err' : 'text-dim'}`}><a.icon /></span>
                {a.label}
              </button>
            </div>
          ))}
        </div>
      </>) : null}
    </div>
  );
};
