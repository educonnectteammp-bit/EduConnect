import type { ComponentType, ReactNode } from 'react';
import { Link } from 'react-router';
import { cx } from '../utils/cx';
import type { Tone } from './Badge';

export interface StatCardProps {
  label: string;
  value: ReactNode;
  /** Short context under the number, e.g. "of 412 active students". */
  hint?: ReactNode;
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /** Colours the icon only; the number stays ink so it is always readable. */
  tone?: Tone;
  /** Makes the whole card a link to the related screen. */
  to?: string;
}

const iconTones: Record<Tone, string> = {
  neutral: 'bg-subtle text-ink-muted',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
};

export function StatCard({ label, value, hint, icon: Icon, tone = 'neutral', to }: StatCardProps) {
  const body = (
    <div className="flex h-full items-start gap-3 p-4">
      {Icon ? (
        <span
          className={cx(
            'flex size-9 shrink-0 items-center justify-center rounded-control',
            iconTones[tone],
          )}
        >
          <Icon className="size-4.5" aria-hidden />
        </span>
      ) : null}
      <div className="min-w-0">
        <p className="text-sm text-ink-muted">{label}</p>
        <p className="mt-0.5 text-2xl font-semibold tracking-tight text-ink tabular-nums">
          {value}
        </p>
        {hint ? <p className="mt-0.5 text-xs text-ink-faint">{hint}</p> : null}
      </div>
    </div>
  );
  const frame = 'block h-full rounded-card border border-line bg-surface shadow-card';
  return to ? (
    <Link to={to} className={cx(frame, 'transition-colors hover:border-brand-200')}>
      {body}
    </Link>
  ) : (
    <div className={frame}>{body}</div>
  );
}
