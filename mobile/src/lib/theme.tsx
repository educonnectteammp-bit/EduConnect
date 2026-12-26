/**
 * The website's design tokens (packages/ui/src/tokens.ts), light and dark. The app opens
 * in the light look; dark or the phone's own setting can be chosen in Settings (ADR-051).
 * The choice is a display preference kept on the phone, not application data.
 */
import * as SecureStore from 'expo-secure-store';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Appearance, Platform, useColorScheme } from 'react-native';
import { colors as light, darkColors as dark, radii } from '@educonnect/ui/tokens';

export type ThemePreference = 'light' | 'dark' | 'system';
export type Palette = typeof light | typeof dark;

const KEY = 'educonnect.theme';

interface ThemeValue {
  c: Palette;
  dark: boolean;
  preference: ThemePreference;
  setPreference(value: ThemePreference): void;
  reduceMotion: boolean;
  radius: { control: number; tile: number; card: number };
}

const ThemeContext = createContext<ThemeValue | null>(null);

/** Inter, as on the website. Built into the Android app (app.config.ts); iOS uses its own font. */
export const FONT = Platform.OS === 'android' ? 'Inter' : undefined;

const rem = (value: string) => Math.round(parseFloat(value) * 16);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('light');
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync(KEY)
      .then((v) => {
        if (v === 'light' || v === 'dark' || v === 'system') setPreferenceState(v);
      })
      .catch(() => undefined);
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => sub.remove();
  }, []);

  // What Android draws itself follows too: the keyboard, dialogs and the navigation buttons.
  useEffect(() => {
    Appearance.setColorScheme(preference === 'system' ? 'auto' : preference);
  }, [preference]);

  const value = useMemo<ThemeValue>(() => {
    const isDark = preference === 'system' ? system === 'dark' : preference === 'dark';
    return {
      c: isDark ? dark : light,
      dark: isDark,
      preference,
      reduceMotion,
      radius: {
        control: rem(radii.control),
        tile: rem(radii.tile),
        card: rem(radii.card),
      },
      setPreference(next) {
        setPreferenceState(next);
        SecureStore.setItemAsync(KEY, next).catch(() => undefined);
      },
    };
  }, [preference, system, reduceMotion]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme outside ThemeProvider');
  return value;
}
