/**
 * The opening splash in the website's cream, peach and lavender (packages/ui/src/tokens.ts).
 * The rest of the app takes its colours from there directly (./theme.tsx).
 *
 * Always the light look: Android draws its first picture before the app can read the
 * person's own choice. `canvas` is repeated in app.config.ts (checked by splash.test.ts).
 */
export const splashColors = {
  canvas: '#fff8f0',
  peach: '#fbe8d7',
  lilac: '#eee8fa',
  glow: 'rgba(232, 154, 99, 0.45)',
  glowLilac: 'rgba(129, 113, 197, 0.4)',
  ink: '#25243a',
  muted: '#5b586b',
  accent: '#8a4a20',
} as const;
