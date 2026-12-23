import { cx } from '../utils/cx';

/** A small count beside a menu item (unread messages, waiting requests). */
export function NavCount({ value, className }: { value?: number; className?: string }) {
  if (!value) return null;
  return (
    <span
      className={cx(
        'inline-flex min-w-5 items-center justify-center rounded-full bg-danger-solid px-1.5 text-[11px] leading-5 font-semibold text-white',
        className,
      )}
    >
      {value > 99 ? '99+' : value}
      <span className="sr-only"> new</span>
    </span>
  );
}
