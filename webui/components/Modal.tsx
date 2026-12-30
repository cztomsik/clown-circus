import { createPortal } from 'preact/compat';
import { useEffect } from 'preact/hooks';
import type { ComponentChildren, HTMLAttributes } from 'preact';

const variants = {
  default: `w-[min(380px,calc(100vw-2rem))] max-h-[min(75vh,600px)] overflow-y-auto`,
  // Fixed-size two-pane picker — the panes scroll internally, not the card.
  wide: `flex w-[min(720px,calc(100vw-2rem))] h-[min(540px,calc(100vh-4rem))] overflow-hidden`,
};

export namespace Modal {
  export interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
    open: boolean;
    onClose: () => void;
    /** Uppercase heading at the top of the card; omit for none. */
    title?: string | null;
    variant?: keyof typeof variants;
    children?: ComponentChildren;
  }
}

// Centered card over a dimmed backdrop. Controlled — the parent owns `open`;
// Escape and a backdrop tap close too. Portaled to document.body: an ancestor
// `backdrop-filter`/`transform` (the header is `material`) would otherwise
// become the containing block for `position:fixed` and pin/clip the overlay.
export const Modal = ({ open, onClose, title = null, variant = 'default', class: className = '', children, ...props }: Modal.Props) => {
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
      <div class={`menu-card relative rounded-xl border border-line shadow-2xl ${variants[variant]} ${className}`} {...props}>
        {title ? <div class="text-[.62rem] font-bold tracking-[.05em] uppercase text-text3 px-4 pt-3.5 pb-2">{title}</div> : null}
        {children}
      </div>
    </div>,
    document.body
  );
};