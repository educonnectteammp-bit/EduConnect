import { cx } from '../utils/cx';

/** Placeholder block shown while content loads (hidden from assistive technology). */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('animate-pulse rounded-control bg-subtle', className)} />;
}

export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden className={cx('flex flex-col gap-2', className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cx('h-3.5', i === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  );
}

/** Table-shaped loading state with an accessible "Loading" label. */
export function TableSkeleton({
  rows = 5,
  columns = 4,
  label = 'Loading',
}: {
  rows?: number;
  columns?: number;
  label?: string;
}) {
  return (
    <div role="status" aria-label={label} className="divide-y divide-line">
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-4 px-4 py-3.5">
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton key={c} className={cx('h-3.5 flex-1', c === 0 ? 'max-w-48' : 'max-w-32')} />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Page or section loading state (Phase 12): a few card-shaped placeholders with the
 * same accessible "status" name a spinner had, so screen readers still hear it.
 */
export function ContentSkeleton({
  label = 'Loading',
  blocks = 3,
  className,
}: {
  label?: string;
  blocks?: number;
  className?: string;
}) {
  return (
    <div role="status" aria-label={label} className={cx('flex flex-col gap-4 py-2', className)}>
      {Array.from({ length: blocks }, (_, i) => (
        <div key={i} className="rounded-card border border-line bg-surface p-4 shadow-card">
          <Skeleton className="mb-3 h-4 w-1/3" />
          <SkeletonText lines={i === 0 ? 3 : 2} />
        </div>
      ))}
    </div>
  );
}
