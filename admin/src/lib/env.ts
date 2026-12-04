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

export const env = {
  apiBaseUrl: resolveApiBaseUrl(),
  mode: import.meta.env.MODE,
  isProduction: import.meta.env.PROD,
} as const;
