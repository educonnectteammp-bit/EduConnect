import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import routes from './contract/backend-routes.json';
import { createMemorySessionStore, type AuthTokens } from './session';

/**
 * Contract between the client and the API (Phase 11): every request any client method
 * can make must match a route the API really has, with the same HTTP method. The route
 * list is generated from the Flask URL map (`python -m tasks.export_routes`) and a
 * backend test keeps it current, so a renamed endpoint fails here, not on a screen.
 */

const ID = '00000000-0000-4000-8000-000000000001';

/**
 * Stands in for any argument: an id in a URL, an empty object in a body or query, a
 * file to upload, or an abort signal that never fires.
 */
class Placeholder extends Blob {
  get aborted() {
    return false;
  }
  override toString() {
    return ID;
  }
  addEventListener() {}
  removeEventListener() {}
}

/**
 * Methods whose first argument is part of the path rather than an id: each is called
 * once for every value the screens pass.
 */
const FIRST_ARGUMENTS: Record<string, string[]> = {
  'api.get': ['/health'],
  'api.download': ['/admin/imports/students/template'],
  'api.request': ['/health'],
  'api.fees.reports.download': ['outstanding', 'defaulters', 'collections', 'structures'],
  'api.exams.reports.download': ['subject', 'result-sheet', `progress/${ID}`],
  'api.attendance.reports.download': ['daily', 'monthly', 'subject', `students/${ID}`],
};

interface Call {
  method: string;
  path: string;
}

function pattern(path: string): RegExp {
  const parts = path.split(/<[^>]+>/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('[^/]+')}$`);
}

const known = routes.map((r) => ({ ...r, re: pattern(r.path) }));

function matches(call: Call) {
  return known.filter((r) => r.method === call.method && r.re.test(call.path));
}

async function everyCall() {
  const calls: Call[] = [];
  const names: string[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ method: init?.method ?? 'GET', path: url.pathname });
    return new Response(JSON.stringify({ success: true, data: {}, request_id: 'r' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const api = createApiClient({
    baseUrl: 'http://api.test',
    fetchImpl: fetchImpl as typeof fetch,
    getAccessToken: () => 'token',
  });

  async function walk(node: unknown, name: string): Promise<void> {
    if (typeof node === 'function') {
      names.push(name);
      const rest = Array.from({ length: Math.max(node.length, 3) }, () => new Placeholder());
      const firsts: unknown[] = FIRST_ARGUMENTS[name] ?? [rest[0]];
      for (const first of firsts) {
        try {
          await (node as (...a: unknown[]) => unknown)(first, ...rest.slice(1));
        } catch {
          // The canned response does not fit every method; only the request matters here.
        }
      }
      return;
    }
    if (node && typeof node === 'object') {
      for (const [key, child] of Object.entries(node)) await walk(child, `${name}.${key}`);
    }
  }
  await walk(api, 'api');

  // Signed-in session: an access token about to expire is refreshed first, and
  // signing out tells the API to end the session.
  const session = createMemorySessionStore();
  const expiresIn = (seconds: number): AuthTokens => ({
    access_token: 'a',
    refresh_token: 'r',
    token_type: 'bearer',
    expires_in: seconds,
    expires_at: Math.floor(Date.now() / 1000) + seconds,
  });
  const signedIn = createApiClient({
    baseUrl: 'http://api.test',
    fetchImpl: fetchImpl as typeof fetch,
    session,
  });
  session.set(expiresIn(5));
  await signedIn.get('/me').catch(() => undefined);
  session.set(expiresIn(3600));
  await signedIn.auth.logout().catch(() => undefined);
  return { calls, names };
}

describe('client ↔ API contract', () => {
  it('only calls routes the API has, with the right method', async () => {
    const { calls, names } = await everyCall();
    expect(names.length).toBeGreaterThan(150);
    const unknown = calls.filter((c) => matches(c).length === 0);
    expect(unknown).toEqual([]);
  });

  it('every API route a screen needs is reachable from the client', async () => {
    const { calls } = await everyCall();
    const used = new Set(calls.flatMap((c) => matches(c).map((r) => `${r.method} ${r.path}`)));
    const unused = known
      .map((r) => `${r.method} ${r.path}`)
      .filter((r) => !used.has(r))
      .sort();
    // Only the provider webhooks: Brevo and Meta call them, never a screen.
    expect(unused).toEqual([
      'GET /api/v1/webhooks/whatsapp',
      'POST /api/v1/webhooks/brevo',
      'POST /api/v1/webhooks/whatsapp',
    ]);
  });
});
