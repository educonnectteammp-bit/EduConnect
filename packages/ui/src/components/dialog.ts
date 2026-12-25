import { useContext, useLayoutEffect, useRef } from 'react';
import { cx } from '../utils/cx';
import { LeavingContext, restOf, usePresence } from '../utils/presence';

const widths = { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl' };

export type DialogSize = keyof typeof widths;

/** The one look of dialogs: a card in the middle, and on phones a sheet at the bottom. */
export function dialogStyles(size: DialogSize) {
  return cx(
    'dialog m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] rounded-card border border-line/70 bg-surface p-0 text-ink shadow-overlay sm:animate-pop',
    'max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:animate-sheet max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[env(safe-area-inset-bottom)]',
    'backdrop:animate-fade backdrop:bg-black/45 backdrop:backdrop-blur-[2px]',
    widths[size],
  );
}

function show(dialog: HTMLDialogElement) {
  dialog.inert = false;
  if (dialog.open) return;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

function hide(dialog: HTMLDialogElement) {
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
  // Until it has faded nobody can click it, tab into it or hear it.
  dialog.inert = true;
}

/**
 * Opens and closes a <dialog> with a prop. The browser then keeps focus inside it and
 * gives focus back to the control that opened it, also when the page takes the whole dialog
 * away. Render the content while `shown`, inside `<Frozen key={run} live={live}>`.
 */
export function useDialog(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  const page = useContext(LeavingContext);
  const live = open && !page?.leaving;
  const { shown, run, gone } = usePresence(live);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (live) return show(dialog);
    if (!dialog.open) return;
    hide(dialog);
    const rest = restOf(dialog);
    if (!rest) return gone();
    page?.wait(rest);
    void rest.then(gone);
  }, [live, page, gone]);

  // Removed while it is open: closed first, or the browser would lose the focus.
  useLayoutEffect(() => {
    const dialog = ref.current;
    return () => {
      if (dialog?.open) hide(dialog);
    };
  }, []);
  return { ref, live, shown, run };
}
