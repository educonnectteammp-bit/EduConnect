import { memo, useLayoutEffect, useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import { LeavingContext, usePresence } from '../utils/presence';

/** Shows what it was given last while it was live, so words do not vanish before their box. */
export const Frozen = memo(
  function Frozen({ children }: { live: boolean; children: ReactNode }) {
    return children;
  },
  (_, next) => !next.live,
);

/**
 * Around a dialog that is only on the page while it is open:
 * `<DialogPresence>{editing ? <CourseModal … /> : null}</DialogPresence>`. The dialog closes
 * at once and gives the focus back; its picture stays for the 150 ms it takes to fade.
 */
export function DialogPresence({ children }: { children: ReactElement | null | false }) {
  const here = Boolean(children);
  const { shown, run, gone } = usePresence(here);
  const waits = useRef<Promise<unknown>[]>([]);
  const leaving = useMemo(
    () => ({ leaving: !here, wait: (rest: Promise<unknown>) => void waits.current.push(rest) }),
    [here],
  );
  // The dialog inside has closed by now: effects run from the inside out.
  useLayoutEffect(() => {
    if (here || !shown) return;
    const rests = waits.current.splice(0);
    if (rests.length) void Promise.all(rests).then(gone);
    else gone();
  }, [here, shown, gone]);
  if (!shown) return null;
  return (
    <LeavingContext.Provider value={leaving}>
      <Frozen key={run} live={here}>
        {children}
      </Frozen>
    </LeavingContext.Provider>
  );
}
