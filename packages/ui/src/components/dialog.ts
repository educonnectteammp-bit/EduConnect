import { useEffect, useRef } from 'react';
import { cx } from '../utils/cx';

const widths = { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl' };

export type DialogSize = keyof typeof widths;

/** The one look of dialogs: a card in the middle, and on phones a sheet at the bottom. */
export function dialogStyles(size: DialogSize) {
  return cx(
    'm-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] rounded-card border border-line/70 bg-surface p-0 text-ink shadow-overlay sm:animate-rise',
    'max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:animate-sheet max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[env(safe-area-inset-bottom)]',
    'backdrop:animate-fade backdrop:bg-black/45 backdrop:backdrop-blur-[2px]',
    widths[size],
  );
}

/**
 * Opens and closes a <dialog> with a prop. The browser then keeps focus inside it and
 * gives focus back to the control that opened it.
 */
export function useDialog(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [open]);
  return ref;
}
