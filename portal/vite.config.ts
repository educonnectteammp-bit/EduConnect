/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { assertNoSecretsInPublicSettings } from '../packages/api-client/src/publicEnv';
import { educonnectIntro } from '../packages/ui/src/intro/plugin';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  // Everything VITE_ is shipped to visitors: refuse server secrets (A-208).
  assertNoSecretsInPublicSettings({ ...env, ...process.env });

  // A production bundle must know where the API lives; never fall back silently.
  if (mode === 'production' && !process.env.VITEST && !env.VITE_API_BASE_URL) {
    throw new Error(
      'VITE_API_BASE_URL is required for production builds (set it in Vercel or in portal/.env.production.local).',
    );
  }

  return {
    plugins: [react(), tailwindcss(), educonnectIntro({ sessionKey: 'educonnect.portal.session' })],
    server: { port: 5174, strictPort: true },
    preview: { port: 4174, strictPort: true },
    build: { sourcemap: 'hidden' },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      // Long form-filling tests run past 5 s under coverage on a busy machine (Phase 11).
      testTimeout: 20_000,
    },
  };
});
