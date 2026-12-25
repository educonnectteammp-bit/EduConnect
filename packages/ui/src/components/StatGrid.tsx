import type { ReactNode } from 'react';
import { cx } from '../utils/cx';

const columnsAt: Record<3 | 4 | 5, string> = {
  3: 'sm:grid-cols-3',
  4: 'lg:grid-cols-4',
  5: 'sm:grid-cols-3 lg:grid-cols-5',
};

/** Stat cards side by side: two across on a phone, `columns` across on a desktop. */
export function StatGrid({
  columns = 4,
  className,
  children,
}: {
  columns?: 3 | 4 | 5;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-figures
      className={cx(
        'grid grid-cols-2 gap-3 sm:gap-4 max-sm:[&>:last-child:nth-child(odd)]:col-span-2',
        columnsAt[columns],
        className,
      )}
    >
      {children}
    </div>
  );
}
