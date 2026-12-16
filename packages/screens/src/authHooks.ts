import { useCallback, useEffect, useState } from 'react';

/** Seconds left until `until` (a Date.now() value), ticking once a second. */
export function useSecondsLeft(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}

const LEAVE_MESSAGE = 'Leave this page? What you typed will be lost.';

/** Asks before the tab closes or reloads while a form is half filled; the returned
 * function asks before an in-app link leaves the form. */
export function useLeaveWarning(dirty: boolean): () => boolean {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  return useCallback(() => !dirty || window.confirm(LEAVE_MESSAGE), [dirty]);
}
