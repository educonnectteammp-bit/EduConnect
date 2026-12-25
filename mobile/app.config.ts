import { existsSync } from 'node:fs';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * EduConnect mobile (Phase 12, ADR-052). Only public values live here: the API
 * address, the web portal address, the Expo project id. No secrets: the server keeps
 * every key, and the Firebase key for Android push is uploaded to Expo, never bundled.
 *
 *   EXPO_PUBLIC_API_BASE_URL   Flask API, e.g. https://api.example.org (no /api/v1)
 *   EXPO_PUBLIC_PORTAL_URL     web portal, for the few things done there (form filling)
 *   EAS_PROJECT_ID             Expo project id; without it push shows "not set up"
 *   GOOGLE_SERVICES_JSON       path to google-services.json (Firebase, Android push)
 */
const googleServices = process.env.GOOGLE_SERVICES_JSON ?? './google-services.json';
const projectId = process.env.EAS_PROJECT_ID?.trim() || undefined;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'EduConnect',
  slug: 'educonnect',
  // The Expo account that owns the EAS project (builds, credentials, push).
  owner: 'educonnectteammps-team',
  version: '1.1.0',
  orientation: 'portrait',
  scheme: 'educonnect',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'org.educonnect.mobile',
  },
  android: {
    package: 'org.educonnect.mobile',
    // Raise with every APK/AAB handed out, so phones install it as an update.
    versionCode: 2,
    adaptiveIcon: {
      backgroundColor: '#75281f',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // Only when the Firebase file is present: the build works without push.
    ...(existsSync(googleServices) ? { googleServicesFile: googleServices } : {}),
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-web-browser',
    ['expo-notifications', { color: '#75281f', defaultChannel: 'default' }],
    [
      'expo-splash-screen',
      {
        // The first picture, before the app's own code runs. src/components/Splash.tsx takes
        // over from it in the same place, so size and colours belong together
        // (splash.test.ts checks them).
        image: './assets/splash-logo.png',
        imageWidth: 118,
        backgroundColor: '#fff8f0',
        dark: { image: './assets/splash-logo.png', backgroundColor: '#17151f' },
      },
    ],
    'expo-dev-client',
  ],
  experiments: { typedRoutes: true },
  extra: {
    apiBaseUrl: process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:5056',
    portalUrl: process.env.EXPO_PUBLIC_PORTAL_URL ?? 'http://localhost:4174',
    pushConfigured: Boolean(projectId) && existsSync(googleServices),
    ...(projectId ? { eas: { projectId } } : {}),
  },
});
