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
  'line-strong': '#8c847e',
  ink: '#1c1917',
  'ink-muted': '#57534e',
  'ink-faint': '#6d6661',
  success: '#15803d',
  'success-soft': '#dcfce7',
  warning: '#b45309',
  'warning-soft': '#fef3c7',
  danger: '#b91c1c',
  'danger-soft': '#fee2e2',
  info: '#1d4ed8',
  'info-soft': '#dbeafe',
  // Solid fills under white text (badges, the danger button, attendance choices).
  // Kept separate from the text colours above so dark mode can lighten text only.
  'success-solid': '#15803d',
  'warning-solid': '#b45309',
  'danger-solid': '#b91c1c',
  'info-solid': '#1d4ed8',
  // The primary action (buttons, selected chips, the logo tile).
  primary: '#75281f',
  'primary-hover': '#5e2019',
  'primary-active': '#461811',
  'on-primary': '#ffffff',
} as const;

/**
 * Dark theme (Phase 12): the same names with values for dark surfaces. The brand
 * and status colours used as text are lightened; solid fills keep white text.
 * Every text pair meets WCAG AA (4.5:1) and control borders 3:1, like the light theme.
 */
export const darkColors = {
  brand: {
    50: '#2c1714',
    100: '#3a1d19',
    200: '#5c2c25',
    300: '#8a4238',
    400: '#c4675e',
    500: '#d98a80',
    600: '#eaa79e',
    700: '#f0bab2',
    800: '#f6d3cd',
    900: '#fbe7e4',
  },
  gold: {
    100: '#3a300f',
    300: '#f6d66b',
    500: '#e3b83a',
    700: '#f0cf6b',
  },
  canvas: '#121010',
  surface: '#1c1918',
  subtle: '#262220',
  line: '#36302d',
  'line-strong': '#7a716b',
  ink: '#f5f2ef',
  'ink-muted': '#c9c1ba',
  'ink-faint': '#a89f98',
  success: '#5cd08a',
  'success-soft': '#12301f',
  warning: '#f0b357',
  'warning-soft': '#33250f',
  danger: '#f58b8b',
  'danger-soft': '#3a1717',
  info: '#8ab4ff',
  'info-soft': '#14223d',
  'success-solid': '#15803d',
  'warning-solid': '#b45309',
  'danger-solid': '#b91c1c',
  'info-solid': '#1d4ed8',
  primary: '#8e3229',
  'primary-hover': '#a8443a',
  'primary-active': '#75281f',
  'on-primary': '#ffffff',
} as const satisfies Record<keyof typeof colors, unknown>;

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

export const tokens = { colors, darkColors, typography, radii, shadows } as const;
export type Tokens = typeof tokens;
