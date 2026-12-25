import { createContext, useCallback, useState } from 'react';

/**
 * Keeps something for the moment it takes to leave the screen. `shown` stays true until the
 * caller says it is `gone`; `run` counts the openings, so a second one starts afresh.
 */
export function usePresence(open: boolean) {
  const [state, setState] = useState({ open, shown: open, run: 0 });
  if (state.open !== open) setState({ open, shown: true, run: state.run + (open ? 1 : 0) });
  const gone = useCallback(
    () => setState((s) => (s.open || !s.shown ? s : { ...s, shown: false })),
    [],
  );
  return { shown: open || state.shown, run: state.run, gone };
}

/** When everything that moves on an element has come to rest; null if nothing does. */
export function restOf(element: Element | null): Promise<unknown> | null {
  const running = element?.getAnimations?.() ?? [];
  return running.length ? Promise.allSettled(running.map((a) => a.finished)) : null;
}

/** Tells a dialog that the page has let go of it, and the page when the dialog has left. */
export const LeavingContext = createContext<{
  leaving: boolean;
  wait(rest: Promise<unknown>): void;
} | null>(null);
