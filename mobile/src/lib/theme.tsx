/**
 * Colours from the shared design tokens (packages/ui/src/tokens.ts), light and dark,
 * following the phone's setting unless the person chose one in Settings (ADR-051).
 * The choice is a display preference kept on the phone, not application data.
 */
import { colors as light, darkColors as dark, radii } from '@educonnect/ui/tokens';
import * as SecureStore from 'expo-secure-store';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AccessibilityInfo, useColorScheme } from 'react-native';

export type ThemePreference = 'light' | 'dark' | 'system';
export type Palette = typeof light | typeof dark;

const KEY = 'educonnect.theme';

interface ThemeValue {
  c: Palette;
  dark: boolean;
  preference: ThemePreference;
  setPreference(value: ThemePreference): void;
  reduceMotion: boolean;
  radius: { control: number; card: number };
}

const ThemeContext = createContext<ThemeValue | null>(null);

const rem = (value: string) => Math.round(parseFloat(value) * 16);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync(KEY)
      .then((v) => {
        if (v === 'light' || v === 'dark') setPreferenceState(v);
      })
      .catch(() => undefined);
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => sub.remove();
  }, []);

  const value = useMemo<ThemeValue>(() => {
    const isDark = preference === 'system' ? system === 'dark' : preference === 'dark';
    return {
      c: isDark ? dark : light,
      dark: isDark,
      preference,
      reduceMotion,
      radius: { control: rem(radii.control), card: rem(radii.card) },
      setPreference(next) {
        setPreferenceState(next);
        const write =
          next === 'system'
            ? SecureStore.deleteItemAsync(KEY)
            : SecureStore.setItemAsync(KEY, next);
        write.catch(() => undefined);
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
