/**
 * The phone app's colours and radii: maroon and gold on warm neutrals.
 *
 * Copied from packages/ui/src/tokens.ts when the web apps moved to the peach, cream and
 * lavender design (December 2026), so the phone keeps its look until its own redesign.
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

/**
 * The opening splash: the web apps' peach, cream and lavender (packages/ui/src/tokens.ts),
 * because the navy and gold logo is hard to see on maroon. `canvas` is repeated in
 * app.config.ts for the picture Android shows first (checked by splash.test.ts).
 */
export const splashColors = {
  light: {
    canvas: '#fff8f0',
    peach: '#fbe8d7',
    lilac: '#eee8fa',
    glow: 'rgba(232, 154, 99, 0.45)',
    glowLilac: 'rgba(129, 113, 197, 0.4)',
    ink: '#25243a',
    muted: '#5b586b',
    accent: '#8a4a20',
  },
  dark: {
    canvas: '#17151f',
    peach: '#3d2b22',
    lilac: '#2f2946',
    glow: 'rgba(232, 154, 99, 0.45)',
    glowLilac: 'rgba(129, 113, 197, 0.4)',
    ink: '#f6f1ec',
    muted: '#cbc4d4',
    accent: '#f3bc93',
  },
} as const;

export const radii = {
  control: '0.5rem',
  card: '0.75rem',
} as const;
