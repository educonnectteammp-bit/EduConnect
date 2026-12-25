import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../utils/cx';
import type { Tone } from './Badge';

const tones: Record<Exclude<Tone, 'neutral'>, string> = {
  success: 'border-success/20 bg-success-soft text-success',
  warning: 'border-warning/20 bg-warning-soft text-warning',
  danger: 'border-danger/20 bg-danger-soft text-danger',
  info: 'border-info/20 bg-info-soft text-info',
};

// A shape per tone, so the meaning never depends on colour alone.
const icons = { success: CircleCheck, warning: TriangleAlert, danger: CircleAlert, info: Info };

export interface AlertProps {
  tone?: Exclude<Tone, 'neutral'>;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function Alert({ tone = 'info', title, children, action, className }: AlertProps) {
  const Icon = icons[tone];
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cx(
        'flex animate-fade flex-wrap items-start justify-between gap-3 rounded-tile border px-4 py-3.5',
        tones[tone],
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 basis-60 gap-3">
        <Icon className="mt-px size-5 shrink-0" aria-hidden />
        <div className="min-w-0">
          {title ? <p className="text-sm font-semibold">{title}</p> : null}
          {children ? (
            <div className={cx('text-sm', title ? 'mt-0.5 text-ink-muted' : 'text-ink')}>
              {children}
            </div>
          ) : null}
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
