import { cx } from '../utils/cx';

/** `tonal` is the soft lavender fill for the chosen tab or filter in a group. */
export type ButtonVariant = 'primary' | 'secondary' | 'tonal' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-on-primary shadow-card hover:bg-primary-hover hover:shadow-raised active:bg-primary-active active:shadow-card',
  secondary:
    'border border-line-strong/50 bg-surface text-ink hover:border-line-strong hover:bg-subtle hover:shadow-card active:bg-line active:shadow-none',
  tonal: 'border border-brand-300 bg-brand-50 text-brand-800 hover:bg-brand-100',
  ghost: 'text-ink-muted hover:bg-subtle hover:text-ink active:bg-line',
  danger:
    'bg-danger-solid text-white shadow-card hover:shadow-raised hover:brightness-90 active:shadow-card active:brightness-75',
};

// Touch screens get 44 px targets whatever the size.
const sizes: Record<ButtonSize, string> = {
  sm: 'h-9 gap-1.5 px-3.5 text-sm pointer-coarse:min-h-11',
  md: 'h-11 gap-2 px-5 text-sm',
};

/** Button classes, also for links that should look like buttons (never nest <button> in <a>). */
export function buttonStyles({
  variant = 'primary',
  size = 'md',
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cx(
    'inline-flex shrink-0 press items-center justify-center rounded-control font-semibold whitespace-nowrap transition',
    // A phone with enlarged text (under 19rem wide): a long label wraps instead of leaving the screen.
    'max-[19rem]:h-auto max-[19rem]:min-h-11 max-[19rem]:max-w-full max-[19rem]:py-1.5 max-[19rem]:whitespace-normal',
    'disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none',
    variants[variant],
    sizes[size],
    className,
  );
}
