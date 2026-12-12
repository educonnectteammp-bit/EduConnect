/**
 * Light, dark or follow the device (Phase 12, ADR-051).
 *
 * The choice is a display preference on this device, kept in localStorage; it is not
 * application data. "system" removes the attribute so the CSS media query decides.
 */
export type ThemePreference = 'light' | 'dark' | 'system';

const KEY = 'educonnect.theme';
const CHOICES: readonly ThemePreference[] = ['light', 'dark', 'system'];

export function getThemePreference(): ThemePreference {
  try {
    const stored = globalThis.localStorage?.getItem(KEY);
    return CHOICES.includes(stored as ThemePreference) ? (stored as ThemePreference) : 'system';
  } catch {
    return 'system';
  }
}

/** Applies a preference to <html>; call once before the first render, and on change. */
export function applyThemePreference(preference: ThemePreference = getThemePreference()) {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  if (preference === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', preference);
}

export function setThemePreference(preference: ThemePreference) {
  try {
    if (preference === 'system') globalThis.localStorage?.removeItem(KEY);
    else globalThis.localStorage?.setItem(KEY, preference);
  } catch {
    // Private browsing may refuse storage: the choice still applies to this visit.
  }
  applyThemePreference(preference);
}
