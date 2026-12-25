import { useCallback, useEffect, useRef } from 'react';

/** A finger lifts first and only then presses: the click still comes within this time. */
const TAP_MS = 350;

/**
 * For what happens when a field loses the focus. An error line that appears at that moment
 * moves everything below it, and when a mouse button or finger is on its way to a link there,
 * the click would miss. The returned function waits for the click to land; leaving the field
 * with the keyboard is not held up.
 */
export function useAfterClick() {
  const pressed = useRef(false);
  const waiting = useRef<(() => void)[]>([]);

  useEffect(() => {
    let timer: number | undefined;
    const landed = () => {
      pressed.current = false;
      waiting.current.splice(0).forEach((run) => run());
    };
    const landIn = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(landed, ms);
    };
    const press = () => {
      window.clearTimeout(timer);
      pressed.current = true;
    };
    // Without a click (a drag, a scroll), letting go counts.
    const release = (event: PointerEvent) => landIn(event.pointerType === 'mouse' ? 0 : TAP_MS);
    const click = () => landIn(0);
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('click', click, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('click', click, true);
    };
  }, []);

  return useCallback((run: () => void) => {
    if (pressed.current) waiting.current.push(run);
    else run();
  }, []);
}
