import type { ComponentType, ReactNode } from 'react';
import { Link } from 'react-router';
import { cx } from '../utils/cx';
import type { AccentTone } from './IconTile';

export interface StatCardProps {
  label: string;
  value: ReactNode;
  /** Short context under the number, e.g. "of 412 active students". */
  hint?: ReactNode;
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /** Pastel background and icon colour; the number stays ink so it is always readable. */
  tone?: AccentTone;
  /** Makes the whole card a link to the related screen. */
  to?: string;
}

const surfaces: Record<AccentTone, string> = {
  neutral: 'bg-surface border-line/70',
  success: 'bg-success-soft border-success/15',
  warning: 'bg-warning-soft border-warning/15',
  danger: 'bg-danger-soft border-danger/15',
  info: 'bg-info-soft border-info/15',
  brand: 'bg-brand-50 border-brand-200/60',
  accent: 'bg-accent-soft border-accent-line/70',
};

const icons: Record<AccentTone, string> = {
  neutral: 'bg-subtle text-ink-muted',
  success: 'bg-surface text-success',
  warning: 'bg-surface text-warning',
  danger: 'bg-surface text-danger',
  info: 'bg-surface text-info',
  brand: 'bg-surface text-brand-700',
  accent: 'bg-surface text-accent-ink',
};

/**
 * The number's size by its longest word, so "Distinction" and "₹12,50,000" do not break in
 * the middle. The card's own width decides, not the screen's; the icon sits beside the
 * number from 13rem, which leaves it less room again.
 */
function valueSize(value: ReactNode) {
  const longest =
    typeof value === 'string' ? Math.max(...value.split(/\s+/).map((word) => word.length)) : 0;
  if (longest > 10)
    return 'text-base @[10.5rem]:text-xl @[13rem]:text-base @[15rem]:text-xl @[17rem]:text-[1.625rem]';
  if (longest > 8) return 'text-xl @[17rem]:text-[1.625rem]';
  return 'text-[1.375rem] @[13rem]:text-[1.625rem]';
}

export function StatCard({ label, value, hint, icon: Icon, tone = 'neutral', to }: StatCardProps) {
  const body = (
    <div className="flex h-full flex-col-reverse items-start justify-end gap-3 p-4 @[13rem]:flex-row @[13rem]:justify-between @[13rem]:p-5">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink-muted">{label}</p>
        <p
          className={cx(
            'mt-1.5 leading-tight font-semibold tracking-tight break-words text-ink tabular-nums',
            valueSize(value),
          )}
        >
          {value}
        </p>
        {hint ? <p className="mt-1.5 text-xs text-ink-muted">{hint}</p> : null}
      </div>
      {Icon ? (
        <span
          className={cx(
            'flex size-11 shrink-0 items-center justify-center rounded-tile',
            icons[tone],
          )}
        >
          <Icon className="size-5" aria-hidden />
        </span>
      ) : null}
    </div>
  );
  const frame = cx('@container block h-full rounded-card border shadow-card', surfaces[tone]);
  return to ? (
    <Link
      to={to}
      className={cx(
        frame,
        'transition duration-200 hover:-translate-y-0.5 hover:shadow-raised motion-reduce:hover:translate-y-0',
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={frame}>{body}</div>
  );
}
