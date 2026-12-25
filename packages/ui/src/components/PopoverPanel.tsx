import { useLayoutEffect, useRef, type HTMLAttributes } from 'react';
import { cx } from '../utils/cx';
import { restOf, usePresence } from '../utils/presence';
import { Frozen } from './Presence';

/**
 * The surface of every panel that opens over the page: menus, notifications, search. It comes
 * down from its button (`[--rise:6px]` on a panel above its button) and fades out as it was,
 * while clicks already go through to the page.
 */
export function PopoverPanel({
  open,
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { open: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const { shown, run, gone } = usePresence(open);
  useLayoutEffect(() => {
    if (open) return;
    const rest = restOf(ref.current);
    if (rest) void rest.then(gone);
    else gone();
  }, [open, gone]);
  if (!shown) return null;
  return (
    <div
      key={run}
      ref={ref}
      data-card
      inert={!open}
      className={cx(
        'z-40 overflow-hidden rounded-card border border-line/70 bg-surface shadow-overlay',
        open ? 'animate-rise' : 'animate-leave',
        className,
      )}
      {...rest}
    >
      <Frozen live={open}>{children}</Frozen>
    </div>
  );
}
