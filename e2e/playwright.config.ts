import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests (Phase 11): the real staff app and portal (Vite dev servers) against
 * the real API on a brand-new, migrated and seeded database (`tasks.local_demo`, mock
 * email and WhatsApp providers, in-memory stand-in for Supabase Auth). Nothing leaves
 * this machine. The browser is the installed Microsoft Edge: no browser is downloaded.
 *
 *   E2E_POSTGRES=postgresql://postgres@127.0.0.1:<port>/postgres npm run e2e
 *
 * Ports 5066 (API), 5183 (staff) and 5184 (portal) keep clear of the demo on 5056/5173/5174.
 */
const server = process.env.E2E_POSTGRES ?? process.env.LOCAL_DEMO_POSTGRES;
if (!server) {
  throw new Error(
    'Set E2E_POSTGRES to a PostgreSQL server URL; each run creates a new database on it.',
  );
}

export const API = 'http://127.0.0.1:5066';
export const STAFF = 'http://localhost:5183';
export const PORTAL = 'http://localhost:5184';
const python =
  process.platform === 'win32' ? String.raw`.venv\Scripts\python.exe` : '.venv/bin/python';

// The API prints the codes and links it would email; the tests read them from this file
// (git-ignored, written again on each run).
const authFolder = fileURLToPath(new URL('./.auth/', import.meta.url));
mkdirSync(authFolder, { recursive: true });

function app(workspace: 'admin' | 'portal', url: string) {
  const port = new URL(url).port;
  return {
    command: `npm run dev -w ${workspace} -- --port ${port} --strictPort`,
    cwd: '..',
    url,
    env: { VITE_API_BASE_URL: API },
    reuseExistingServer: false,
    timeout: 120_000,
  };
}

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  // One shared database: tests run one at a time so they never race on the same records.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    // The opening animation has its own journeys (intro.spec.ts); the others start after it.
    storageState: {
      cookies: [],
      origins: [STAFF, PORTAL].map((origin) => ({
        origin,
        localStorage: [{ name: 'educonnect.intro', value: '1' }],
      })),
    },
    channel: 'msedge',
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    { name: 'journeys', dependencies: ['setup'], testMatch: /\.spec\.ts/ },
  ],
  webServer: [
    {
      command:
        `${python} -m tasks.local_demo --port 5066 --server ${server} ` +
        `--staff-url ${STAFF} --portal-url ${PORTAL} > ../e2e/.auth/api.log 2>&1`,
      cwd: '../backend',
      // EduConnect AI is "set up" with a placeholder that points nowhere, so the journeys
      // never call Groq (they ask only what the backend answers itself) and never use a
      // real key from backend/.env.
      env: {
        GROQ_API_KEY: 'e2e-placeholder-not-a-key',
        GROQ_MODEL: 'e2e-model',
        GROQ_BASE_URL: 'http://127.0.0.1:9/v1',
      },
      url: `${API}/api/v1/health`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
    app('admin', STAFF),
    app('portal', PORTAL),
  ],
});
