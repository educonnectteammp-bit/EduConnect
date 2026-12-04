/**
 * EduConnect design tokens: the single list of colours, type, radii and shadows.
 *
 * The web apps consume them as Tailwind theme variables (see styles/theme.css,
 * which must stay in sync; a unit test enforces it). The optional mobile app can
 * import this object directly.
 *
 * Palette: institutional maroon and gold taken from the college's own branding,
 * on warm neutrals. Text colours meet WCAG AA contrast on the surfaces they sit on.
 */
export const colors = {
  brand: {
    50: '#fbf3f2',
    100: '#f5e1df',
    200: '#ebc2be',
    300: '#db9891',
    400: '#c4675e',
    500: '#a8443a',
    600: '#8e3229',
    700: '#75281f',
    800: '#5e2019',
    900: '#461811',
  },
  gold: {
    100: '#fdf3cf',
    300: '#f6d66b',
    500: '#d9a91a',
    700: '#8a6a0c',
  },
  canvas: '#f7f6f4',
  surface: '#ffffff',
  subtle: '#f1efec',
  line: '#e4e1dc',
  'line-strong': '#cfcac3',
  ink: '#1c1917',
  'ink-muted': '#57534e',
  'ink-faint': '#78716c',
  success: '#15803d',
  'success-soft': '#dcfce7',
  warning: '#b45309',
  'warning-soft': '#fef3c7',
  danger: '#b91c1c',
  'danger-soft': '#fee2e2',
  info: '#1d4ed8',
  'info-soft': '#dbeafe',
} as const;

export const typography = {
  fontSans:
    'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Helvetica Neue", Arial, sans-serif',
  fontMono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
} as const;

export const radii = {
  control: '0.5rem',
  card: '0.75rem',
} as const;

export const shadows = {
  card: '0 1px 2px 0 rgb(28 25 23 / 0.06)',
  overlay: '0 10px 30px -10px rgb(28 25 23 / 0.25)',
} as const;

export const tokens = { colors, typography, radii, shadows } as const;
export type Tokens = typeof tokens;
