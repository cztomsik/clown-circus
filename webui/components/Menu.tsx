import { useState, useEffect } from 'preact/hooks';
import { IconBtn } from './Button';

// Icon-triggered popover (the ⋮ menus, the slash palette). Owns its open
// state: a backdrop click, Escape, or a selection closes it; `resetKey`
// changes close it too. Items: `{ key, label, icon, title, danger?, rule? }`.
export const MENU_ITEM = 'flex items-center gap-[11px] w-full px-2.5 py-[7px] rounded-lg text-[.83rem] cursor-pointer';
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