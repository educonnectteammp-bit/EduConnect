import type { ComponentType } from 'react';
import { cx } from '../utils/cx';
import type { Tone } from './Badge';

/** Status tones plus the two decorative ones: lavender (academic) and peach (highlights). */
export type AccentTone = Tone | 'brand' | 'accent';

const tiles: Record<AccentTone, string> = {
  neutral: 'bg-subtle text-ink-muted',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
  brand: 'bg-brand-50 text-brand-700',
  accent: 'bg-accent-soft text-accent-ink',
};

const sizes = { md: 'size-10', lg: 'size-12' };

/** A decorative icon in a rounded pastel tile. */
export function IconTile({
  icon: Icon,
  tone = 'brand',
  size = 'md',
  className,
}: {
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  tone?: AccentTone;
  size?: keyof typeof sizes;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'flex shrink-0 items-center justify-center rounded-control transition-colors',
        sizes[size],
        tiles[tone],
        className,
      )}
    >
      <Icon className={size === 'lg' ? 'size-6' : 'size-5'} aria-hidden />
    </span>
  );
}
