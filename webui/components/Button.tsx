import type { ButtonHTMLAttributes } from 'preact';

export const IconBtn = ({ class: className = '', size = 'md', children, ...rest }: Omit<Button.Props, 'variant'>) => (
  <Button {...rest} variant="ghost" size={size} class={`px-0! ${className}`}>{children}</Button>
);

const variants = {
  default: `text-ink hover:bg-material2`,
  ghost: `text-dim hover:bg-material2 hover:text-ink`,
  primary: `text-white grad-accent hover:brightness-105`,
  danger: `text-white bg-err hover:brightness-105`,
};

const sizes = {
  sm: 'h-6 min-w-6 px-2.5 text-xs gap-1',
  md: 'h-8 min-w-8 px-3 text-sm gap-1.5',
  lg: 'h-10 min-w-10 px-4 text-base gap-2',
};

export namespace Button {
  export interface Props extends ButtonHTMLAttributes {
    variant?: keyof typeof variants;
    size?: keyof typeof sizes;
  }
}

export const Button = ({ class: className = '', variant = 'default', size = 'md', ...props }: Button.Props) => (
  <button type="button" class={`inline-flex items-center justify-center rounded-lg font-medium disabled:opacity-50 enabled:cursor-pointer ${sizes[size]} ${variants[variant]} ${className}`} {...props} />
);

Button.Base = ({ type = "button", variant: _variant, size: _size, class: className = "", ...props }: Button.Props) => (
  <button type={type} class={`enabled:cursor-pointer ${className}`} {...props} />
)
