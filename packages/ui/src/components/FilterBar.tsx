import type { ReactNode } from 'react';
import { cx } from '../utils/cx';

/** On phones filters sit two by two, so the list below starts higher on the page. */
export const PHONE_FILTERS =
  'max-sm:grid max-sm:grid-cols-1 max-sm:[&>*]:max-w-none max-sm:[&>*]:min-w-0 max-sm:[&>*]:w-auto max-sm:[&>:only-child]:col-span-full min-[22.5rem]:max-sm:grid-cols-2 max-sm:[&_select]:pr-1 max-sm:[&_select]:pl-3';

/** The row of filters above a table. On phones each filter takes the full width. */
export function FilterBar({
  label = 'Filters',
  className,
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cx(
        'flex flex-wrap items-end gap-3 border-b border-line/70 px-5 py-4 sm:[&>*]:min-w-40',
        PHONE_FILTERS,
        className,
      )}
    >
      {children}
    </div>
  );
}
