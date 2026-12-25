import { useState } from 'react';
import { cx } from '../utils/cx';

/**
 * A small count beside a menu item (unread messages, waiting requests). It makes itself
 * noticed once when the count goes up, and is quiet when something has been read.
 */
export function NavCount({ value = 0, className }: { value?: number; className?: string }) {
  const [seen, setSeen] = useState({ value, rises: 0 });
  if (seen.value !== value) setSeen({ value, rises: seen.rises + (value > seen.value ? 1 : 0) });
  if (!value) return null;
  return (
    <span
      key={seen.rises}
      className={cx(
        'inline-flex min-w-5 items-center justify-center rounded-full bg-danger-solid px-1.5 text-[11px] leading-5 font-semibold text-white',
        seen.rises > 0 && 'animate-settle',
        className,
      )}
    >
      {value > 99 ? '99+' : value}
      <span className="sr-only"> new</span>
    </span>
  );
}
