/**
 * Public runtime configuration. Only VITE_* variables are available here and they
 * end up in the browser bundle, so they must never contain secrets.
 */
const DEV_API_BASE_URL = 'http://localhost:5000';

function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  // vite.config.ts refuses production builds without VITE_API_BASE_URL.
  return DEV_API_BASE_URL;
}

/** Address of the portal (the teacher login links back to its role choice). Public; defaults to the live address (A-171). */
function resolveOtherApp(): string {
  const configured = import.meta.env.VITE_PORTAL_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  return import.meta.env.PROD
    ? 'https://educonnect-portal-vert.vercel.app'
    : 'http://localhost:5174';
}

export const env = {
  apiBaseUrl: resolveApiBaseUrl(),
  portalAppUrl: resolveOtherApp(),
  mode: import.meta.env.MODE,
  isProduction: import.meta.env.PROD,
} as const;
