import type { ButtonHTMLAttributes } from 'preact';

const ICON_BTN = 'w-[30px] h-[30px] rounded-lg grid place-items-center text-dim hover:bg-material2 hover:text-ink border border-transparent flex-none cursor-pointer';

// Square ghost icon button — the default shape for every icon-only action; `class` can tweak size/colour.
export const IconBtn = ({ class: cls = '', children, ...rest }) => (
  <button type="button" class={`${ICON_BTN} ${cls}`} {...rest}>{children}</button>
);

// --- Variant-based Button — the eventual replacement for IconBtn ---

// Geometry lives in the base class below — variants only paint, so no
// variant can drift to a different height or padding again.
const variants = {
  default: `text-ink hover:bg-material2`,
  ghost: `text-dim hover:bg-material2 hover:text-ink`,
  primary: `text-white grad-accent hover:brightness-105`,
  danger: `text-white bg-err hover:brightness-105`,
};

export namespace Button {
  export interface Props extends ButtonHTMLAttributes {
    variant?: keyof typeof variants;
  }
}

export const Button = ({ class: className = '', variant = 'default', ...props }: Button.Props) => (
  <button type="button" class={`inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg text-sm font-medium disabled:opacity-50 enabled:cursor-pointer ${variants[variant]} ${className}`} {...props} />
);

Button.Base = ({ type = "button", class: className = "", ...props }: Button.Props) => (
  <button type={type} class={`enabled:cursor-pointer ${className}`} {...props} />
)
