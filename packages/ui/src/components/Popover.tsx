import { useId, useRef, useState, type ReactNode } from 'react';
import { cx } from '../utils/cx';
import { popoverStyles, useDismiss } from './popoverParts';

/**
 * A button that opens a small panel. Escape, a click outside or tabbing away closes it.
 * `wide` panels span the top bar on phones, where the button is not at the screen's edge.
 */
export function Popover({
  label,
  trigger,
  buttonClassName,
  wide = false,
  className,
  children,
}: {
  /** Accessible name of the button. */
  label: string;
  trigger: ReactNode;
  buttonClassName?: string;
  wide?: boolean;
  /** Width of the panel, e.g. "w-64" or, for a wide one, "sm:w-96". */
  className: string;
  children(close: () => void): ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const close = () => setOpen(false);
  useDismiss(open, close, root, button);
  return (
    <div
      ref={root}
      className="relative"
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next && !event.currentTarget.contains(next)) close();
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className={cx(
          'rounded-control transition-colors hover:bg-subtle hover:text-ink',
          open && 'bg-subtle text-ink',
          buttonClassName,
        )}
      >
        {trigger}
      </button>
      {open ? (
        <div
          id={panelId}
          data-card
          className={popoverStyles(
            cx(
              wide
                ? 'max-sm:fixed max-sm:inset-x-2 max-sm:top-16 sm:absolute sm:right-0 sm:mt-2'
                : 'absolute right-0 mt-2',
              className,
            ),
          )}
        >
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}
