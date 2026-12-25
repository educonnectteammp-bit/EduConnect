/**
 * The rules of the opening splash, apart from the drawing (components/Splash.tsx).
 * Reasons and timings: ANIMATION_IMPLEMENTATION_PLAN.md, section 6.
 */
import { ApiClientError } from '@educonnect/api-client';

/** What the app knows about the saved session while it starts. */
export type StartState = 'checking' | 'ready' | 'unreachable';

export type SplashStage = 'opening' | 'checking' | 'slow' | 'unreachable' | 'leaving';

/** Milliseconds since the splash was drawn. */
export const SPLASH_TIMES = {
  /** The animation is complete; the app shows as soon as it is ready. */
  minimum: 1500,
  /** The same with reduced motion: long enough to read the name. */
  calm: 800,
  /** Still no answer: say what the app is waiting for. */
  status: 2000,
  /** Say why it can take long. */
  note: 6000,
  leave: 250,
} as const;

/**
 * The native picture (app.config.ts) shows the logo at 92% of its final size, and the
 * app starts from exactly that, so the change from one to the other cannot be seen.
 */
export const SPLASH_LOGO = { size: 128, nativeSize: 118 } as const;

export function splashStage(start: StartState, elapsed: number, minimum: number): SplashStage {
  if (start === 'ready') return elapsed >= minimum ? 'leaving' : 'opening';
  if (start === 'unreachable') return elapsed >= minimum ? 'unreachable' : 'opening';
  if (elapsed >= SPLASH_TIMES.note) return 'slow';
  return elapsed >= SPLASH_TIMES.status ? 'checking' : 'opening';
}

/**
 * Whether a failed session check means "no answer" (keep the session, offer to try
 * again) and not a decision of the server about this account.
 */
export function isUnreachable(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) return true;
  // A Wi-Fi sign-in page answers in the server's place, with something we cannot read.
  if (error.code === 'invalid_response') return true;
  return error.isNetworkError || error.status === 429 || error.status >= 500;
}
