import { cx } from '../utils/cx';

/** Placeholder block shown while content loads (hidden from assistive technology). */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('animate-pulse rounded-control bg-line/60', className)} />;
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

/** Table-shaped loading state. Like a table, its rows stack where there is little room. */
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
    <div role="status" aria-label={label} data-alone className="@container">
      {Array.from({ length: rows }, (_, r) => (
        <div
          key={r}
          className="flex flex-col gap-3 border-b border-line/70 px-5 py-4 last:border-b-0 @min-[36rem]:flex-row @min-[36rem]:items-center @min-[36rem]:gap-5"
        >
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton
              key={c}
              className={cx(
                'h-3.5 @min-[36rem]:w-auto @min-[36rem]:flex-1',
                c === 0 ? 'w-1/2' : c === 1 ? 'w-4/5' : c === 2 ? 'w-2/5' : '@max-[36rem]:hidden',
              )}
            />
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
        <div key={i} data-alone="padded">
          <Skeleton className="mb-3 h-4 w-1/3" />
          <SkeletonText lines={i === 0 ? 3 : 2} />
        </div>
      ))}
    </div>
  );
}

/** A whole page that is still loading: its title, then cards. */
export function PageSkeleton({ label = 'Loading page' }: { label?: string }) {
  return (
    <div role="status" aria-label={label}>
      <Skeleton className="mb-4 h-3.5 w-40" />
      <div className="mb-6 flex items-center gap-4">
        <Skeleton className="size-12 max-sm:hidden" />
        <div className="flex-1 space-y-2.5">
          <Skeleton className="h-7 w-56 max-w-full" />
          <Skeleton className="h-3.5 w-80 max-w-full" />
        </div>
      </div>
      <div className="grid gap-4">
        {[3, 2, 2].map((lines, i) => (
          <div key={i} data-alone className="p-5">
            <Skeleton className="mb-4 h-4 w-1/3" />
            <SkeletonText lines={lines} />
          </div>
        ))}
      </div>
    </div>
  );
}
