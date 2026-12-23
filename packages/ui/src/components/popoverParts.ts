import { useEffect, type RefObject } from 'react';
import { cx } from '../utils/cx';

/** Closes a panel on Escape (focus goes back to its button) and on a click outside. */
export function useDismiss(
  open: boolean,
  close: () => void,
  root: RefObject<HTMLElement | null>,
  focusBack?: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
        focusBack?.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close, root, focusBack]);
}

/** The surface of every panel that opens over the page: menus, notifications, search. */
export function popoverStyles(className?: string) {
  return cx(
    'z-40 animate-rise overflow-hidden rounded-card border border-line/70 bg-surface shadow-overlay',
    className,
  );
}
