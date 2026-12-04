import { cx } from '../utils/cx';

export interface SpinnerProps {
  size?: 'sm' | 'md';
  /** Accessible label. Pass null when the spinner sits inside a labelled control. */
  label?: string | null;
  className?: string;
}

export function Spinner({ size = 'md', label = 'Loading', className }: SpinnerProps) {
  return (
    <span
      role={label ? 'status' : undefined}
      aria-label={label ?? undefined}
      aria-hidden={label ? undefined : true}
      className={cx(
        'inline-block animate-spin rounded-full border-2 border-current border-r-transparent',
        size === 'sm' ? 'size-4' : 'size-5',
        className,
      )}
    />
  );
}
