import { GraduationCap } from 'lucide-react';
import { useEffect, useState } from 'react';

/** How long a start may take before the page explains the wait. */
const SLOW_AFTER_MS = 4000;

export interface LoadingScreenProps {
  /** What is really going on, e.g. "Checking your session…". */
  label: string;
  /** Added once the wait is unusually long. */
  slowNote?: string;
}

/**
 * The whole screen while the app cannot show a page yet. It has the same place and size
 * as the start-up screen in `intro/boot.html`, so one turns into the other unnoticed.
 */
export function LoadingScreen({ label, slowNote }: LoadingScreenProps) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div
      role="status"
      className="flex min-h-[80vh] flex-col items-center justify-center gap-5 p-4 text-center text-sm text-ink-muted"
    >
      <span
        aria-hidden
        className="flex size-14 animate-pulse items-center justify-center rounded-tile bg-linear-to-br from-accent-base to-accent-strong text-[#25243a]"
      >
        <GraduationCap className="size-8.75" strokeWidth={2.25} />
      </span>
      <span className="relative">
        {label}
        {/* Below the label without moving it. */}
        {slow && slowNote ? (
          <span className="absolute top-full left-1/2 mt-2 w-max max-w-[min(24rem,88vw)] -translate-x-1/2 animate-fade text-balance">
            {slowNote}
          </span>
        ) : null}
      </span>
    </div>
  );
}
