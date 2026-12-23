import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../utils/cx';
import { Button } from './Button';

export interface ErrorStateProps {
  title?: ReactNode;
  message: ReactNode;
  onRetry?: () => void;
  /** One line with the retry beside it, for small panels and lists inside a card. */
  compact?: boolean;
  className?: string;
}

/** In-place error for a section that failed to load, with a retry action. */
export function ErrorState({
  title = "We couldn't load this",
  message,
  onRetry,
  compact = false,
  className,
}: ErrorStateProps) {
  const retry = onRetry ? (
    <Button variant="secondary" size="sm" onClick={onRetry}>
      Try again
    </Button>
  ) : null;
  if (compact) {
    return (
      <div
        role="alert"
        className={cx('flex flex-wrap items-center justify-between gap-3 text-sm', className)}
      >
        <p className="flex min-w-0 flex-1 basis-40 items-start gap-2 text-danger">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0">{message}</span>
        </p>
        {retry}
      </div>
    );
  }
  return (
    <div
      role="alert"
      data-alone
      className={cx('flex flex-col items-center px-6 py-10 text-center', className)}
    >
      <div className="mb-4 flex size-14 items-center justify-center rounded-card bg-danger-soft text-danger">
        <CircleAlert className="size-6" aria-hidden />
      </div>
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <p className="mt-1 max-w-sm text-sm text-ink-muted">{message}</p>
      {retry ? <div className="mt-4">{retry}</div> : null}
    </div>
  );
}
