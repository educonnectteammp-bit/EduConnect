/**
 * EduConnect design tokens: the single list of colours, type, radii and shadows.
 *
 * The web apps consume them as Tailwind theme variables (see styles/theme.css, which
 * must stay in sync; a unit test enforces it). The phone app has its own copy of the
 * earlier palette (mobile/src/lib/palette.ts) until its redesign.
 *
 * Palette (A-170): warm cream pages, white cards, and pastel accents.
 *   primary  orange, main actions. Its label is dark navy: white on this orange is
 *            only 2.3:1, navy is 6.6:1.
 *   brand    lavender: links, selection, focus, charts and academic information.
 *   accent   peach and orange highlights.
 *   info     blue for information; success is mint, for completed and positive states.
 * Text meets WCAG AA (4.5:1) on every surface it is used on; tokens.test.ts checks it.
 */
export const colors = {
  brand: {
    50: '#eee8fa',
    100: '#e2d9f6',
    200: '#cdc0ee',
    300: '#ad9ddf',
    400: '#8171c5',
    500: '#8171c5',
    600: '#6c5bb2',
    700: '#5b4a9e',
    800: '#473a80',
    900: '#342a60',
  },
  accent: {
    soft: '#fbe8d7',
    line: '#f3cfb0',
    base: '#e89a63',
    strong: '#c97845',
    ink: '#8a4a20',
  },
  canvas: '#fff8f0',
  surface: '#ffffff',
  subtle: '#faf1e7',
  line: '#e8dccf',
  'line-strong': '#8a8071',
  ink: '#25243a',
  'ink-muted': '#5b586b',
  'ink-faint': '#676475',
  success: '#2f6b50',
  'success-soft': '#e4f2e8',
  warning: '#8a4b12',
  'warning-soft': '#fcebcb',
  danger: '#b3372f',
  'danger-soft': '#fbe3e1',
  info: '#315c78',
  'info-soft': '#e5f1f8',
  'success-solid': '#2f6b50',
  'warning-solid': '#8a4b12',
  'danger-solid': '#b3372f',
  'info-solid': '#315c78',
  'brand-solid': '#5b4a9e',
  primary: '#e89a63',
  'primary-hover': '#e08c50',
  'primary-active': '#d47f44',
  'on-primary': '#25243a',
} as const;

/**
 * Dark theme: the same names on warm plum surfaces. Text colours are lightened; solid
 * fills keep white text, and the orange primary keeps its navy label.
 */
export const darkColors = {
  brand: {
    50: '#2f2946',
    100: '#3a3258',
    200: '#4d4374',
    300: '#6a5d9c',
    400: '#8171c5',
    500: '#9385d3',
    600: '#a797e2',
    700: '#c3b7f0',
    800: '#d9d0f8',
    900: '#ece7fc',
  },
  accent: {
    soft: '#3d2b22',
    line: '#5c4030',
    base: '#e89a63',
    strong: '#f0ab79',
    ink: '#f3bc93',
  },
  canvas: '#17151f',
  surface: '#211e2c',
  subtle: '#2b2738',
  line: '#3a3549',
  'line-strong': '#857d9a',
  ink: '#f6f1ec',
  'ink-muted': '#cbc4d4',
  'ink-faint': '#aba3b8',
  success: '#86cfa8',
  'success-soft': '#1e3329',
  warning: '#f0bb72',
  'warning-soft': '#3a2c16',
  danger: '#f59a93',
  'danger-soft': '#3f2024',
  info: '#94c5e4',
  'info-soft': '#1d2f3d',
  'success-solid': '#2f6b50',
  'warning-solid': '#8a4b12',
  'danger-solid': '#b3372f',
  'info-solid': '#315c78',
  'brand-solid': '#5b4a9e',
  primary: '#e89a63',
  'primary-hover': '#f0ab79',
  'primary-active': '#d98a52',
  'on-primary': '#25243a',
} as const satisfies Record<keyof typeof colors, unknown>;

export const typography = {
  fontSans:
    '"Inter Variable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Helvetica Neue", Arial, sans-serif',
  fontMono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
} as const;

export const radii = {
  control: '0.75rem',
  tile: '1rem',
  card: '1.25rem',
} as const;

export const shadows = {
  card: '0 1px 2px 0 rgb(72 52 32 / 0.04), 0 10px 28px -16px rgb(72 52 32 / 0.16)',
  raised: '0 2px 4px 0 rgb(72 52 32 / 0.05), 0 18px 36px -18px rgb(72 52 32 / 0.24)',
  overlay: '0 24px 56px -20px rgb(37 36 58 / 0.35)',
} as const;

/** How long things take: `fast` for hover and press, `normal` for cards, pages and dialogs. */
export const motion = {
  fast: '150ms',
  normal: '220ms',
  slow: '350ms',
  intro: '800ms',
  /** The gap between neighbours that appear one after the other. */
  step: '60ms',
} as const;

/** `enter` for what appears, `exit` for what leaves, `move` for what changes place or colour. */
export const easings = {
  enter: 'cubic-bezier(0.22, 1, 0.36, 1)',
  exit: 'cubic-bezier(0.4, 0, 1, 1)',
  move: 'cubic-bezier(0.4, 0, 0.2, 1)',
} as const;

export const tokens = {
  colors,
  darkColors,
  typography,
  radii,
  shadows,
  motion,
  easings,
} as const;
export type Tokens = typeof tokens;
