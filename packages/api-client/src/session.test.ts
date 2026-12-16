// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from './client';
import { createMemorySessionStore, createSessionStore, type AuthTokens } from './session';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
const ok = (data: unknown, meta?: unknown) =>
  jsonResponse({ success: true, data, meta, request_id: 'r' });
const fail = (status: number, code: string) =>
  jsonResponse({ success: false, error: { code, message: code }, request_id: 'r' }, status);

const now = () => Math.floor(Date.now() / 1000);
function tokens(name: string, ttl = 3600): AuthTokens {
  return {
    access_token: `access-${name}`,
    refresh_token: `refresh-${name}`,
    token_type: 'bearer',
    expires_in: ttl,
    expires_at: now() + ttl,
  };
}

type Call = { path: string; method: string; auth: string | undefined; body: unknown };

/** A fake API: routes by "METHOD /path" (without /api/v1), records every call. */
function fakeApi(routes: Record<string, (call: Call) => Response | Promise<Response>>) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(url)).pathname.replace('/api/v1', '');
    const method = init.method ?? 'GET';
    const headers = init.headers as Record<string, string>;
    const call: Call = {
      path,
      method,
      auth: headers.Authorization,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const route = routes[`${method} ${path}`];
    if (!route) throw new TypeError(`unexpected ${method} ${path}`);
    return route(call);
  });
  return { fetchImpl, calls };
}

afterEach(() => localStorage.clear());

describe('signed-in API client', () => {
  it('stores the session on login and never sends a token to public endpoints', async () => {
    const session = createMemorySessionStore();
    const { fetchImpl, calls } = fakeApi({
      'POST /auth/login': () => ok({ ...tokens('a'), user: { id: 'u1', role: 'TEACHER' } }),
    });
    const api = createApiClient({ baseUrl: 'http://api.test', session, fetchImpl });

    const user = await api.auth.login('t@x.edu', 'Correct-pass1', 'staff');
    expect(user).toEqual({ id: 'u1', role: 'TEACHER' });
    expect(session.get()?.access_token).toBe('access-a');
    expect(session.get()).not.toHaveProperty('user');
    expect(calls[0]!.auth).toBeUndefined();
  });

  it('refreshes an expired access token once and retries the request', async () => {
    const session = createMemorySessionStore();
    session.set(tokens('old'));
    const { fetchImpl, calls } = fakeApi({
      'GET /me': (call) =>
        call.auth === 'Bearer access-new' ? ok({ id: 'u1' }) : fail(401, 'invalid_token'),
      'POST /auth/refresh': (call) => {
        expect(call.body).toEqual({ refresh_token: 'refresh-old' });
        return ok(tokens('new'));
      },
    });
    const api = createApiClient({ baseUrl: 'http://api.test', session, fetchImpl });

    await expect(api.me()).resolves.toEqual({ id: 'u1' });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /me',
      'POST /auth/refresh',
      'GET /me',
    ]);
    expect(session.get()?.refresh_token).toBe('refresh-new');
  });

  it('shares one refresh between parallel requests', async () => {
    const session = createMemorySessionStore();
    session.set(tokens('old'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { fetchImpl, calls } = fakeApi({
      'GET /me': (call) =>
        call.auth === 'Bearer access-new' ? ok({}) : fail(401, 'invalid_token'),
      'GET /auth/sessions': (call) =>
        call.auth === 'Bearer access-new' ? ok([]) : fail(401, 'invalid_token'),
      'POST /auth/refresh': async () => {
        await gate;
        return ok(tokens('new'));
      },
    });
    const api = createApiClient({ baseUrl: 'http://api.test', session, fetchImpl });

    const both = Promise.all([api.me(), api.auth.sessions()]);
    await vi.waitFor(() => expect(calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1));
    release();
    await both;
    expect(calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
  });

  it('refreshes ahead of time when the token is about to expire', async () => {
    const session = createMemorySessionStore();
    session.set(tokens('old', 20));
    const { fetchImpl, calls } = fakeApi({
      'POST /auth/refresh': () => ok(tokens('new')),
      'GET /me': () => ok({}),
    });
    const api = createApiClient({ baseUrl: 'http://api.test', session, fetchImpl });
    await api.me();
    expect(calls.map((c) => c.path)).toEqual(['/auth/refresh', '/me']);
    expect(calls[1]!.auth).toBe('Bearer access-new');
  });

  it('ends the session without refreshing when the server revoked it', async () => {
    const session = createMemorySessionStore();
    session.set(tokens('a'));
    const onSessionExpired = vi.fn();
    const { fetchImpl, calls } = fakeApi({ 'GET /me': () => fail(401, 'session_revoked') });
    const api = createApiClient({
      baseUrl: 'http://api.test',
      session,
      fetchImpl,
      onSessionExpired,
    });

    await expect(api.me()).rejects.toMatchObject({ code: 'session_revoked', status: 401 });
    expect(session.get()).toBeNull();
    expect(onSessionExpired).toHaveBeenCalledWith('session_revoked');
    expect(calls.some((c) => c.path === '/auth/refresh')).toBe(false);
  });

  it('ends the session when the refresh token is rejected', async () => {
    const session = createMemorySessionStore();
    session.set(tokens('a'));
    const { fetchImpl } = fakeApi({
      'GET /me': () => fail(401, 'invalid_token'),
      'POST /auth/refresh': () => fail(401, 'invalid_refresh_token'),
    });
    const api = createApiClient({ baseUrl: 'http://api.test', session, fetchImpl });
    await expect(api.me()).rejects.toMatchObject({ status: 401 });
    expect(session.get()).toBeNull();
  });

  it('keeps the session when the network fails during a refresh', async () => {
    const session = createMemorySessionStore();
    session.set(tokens('a'));
    const { fetchImpl } = fakeApi({
      'GET /me': () => fail(401, 'invalid_token'),
      'POST /auth/refresh': () => {
        throw new TypeError('offline');
      },
    });
    const api = createApiClient({ baseUrl: 'http://api.test', session, fetchImpl });
    await expect(api.me()).rejects.toMatchObject({ code: 'network_error', status: 0 });
    expect(session.get()?.access_token).toBe('access-a');
  });

  it('logs out on the server and always clears the local session', async () => {
    const session = createMemorySessionStore();
    session.set(tokens('a'));
    const { fetchImpl, calls } = fakeApi({
      'POST /auth/logout': () => fail(500, 'internal_error'),
    });
    const api = createApiClient({ baseUrl: 'http://api.test', session, fetchImpl });
    await api.auth.logout('global');
    expect(calls[0]).toMatchObject({ auth: 'Bearer access-a', body: { scope: 'global' } });
    expect(session.get()).toBeNull();
  });

  it('reads pagination metadata', async () => {
    const session = createMemorySessionStore();
    session.set(tokens('a'));
    const { fetchImpl, calls } = fakeApi({
      'GET /students': () => ok([{ id: 's1' }], { page: 2, page_size: 1, total: 7 }),
    });
    const api = createApiClient({ baseUrl: 'http://api.test', session, fetchImpl });
    await expect(api.students.list({ q: 'neha', page: 2, page_size: 1 })).resolves.toEqual({
      items: [{ id: 's1' }],
      page: 2,
      page_size: 1,
      total: 7,
    });
    expect(fetchImpl.mock.calls[0]![0]).toBe(
      'http://api.test/api/v1/students?q=neha&page=2&page_size=1',
    );
    expect(calls).toHaveLength(1);
  });
});

describe('session store', () => {
  it('persists, ignores malformed data and follows other tabs', () => {
    localStorage.setItem('k', '{"not":"tokens"}');
    const store = createSessionStore('k');
    expect(store.get()).toBeNull();

    const seen: (AuthTokens | null)[] = [];
    store.subscribe((t) => seen.push(t));
    store.set(tokens('a'));
    expect(JSON.parse(localStorage.getItem('k')!).access_token).toBe('access-a');

    // Another tab signs out.
    localStorage.removeItem('k');
    window.dispatchEvent(new StorageEvent('storage', { key: 'k' }));
    expect(store.get()).toBeNull();
    expect(seen.map((t) => t?.access_token ?? null)).toEqual(['access-a', null]);
  });

  it('keeps a session without "Remember me" only until the browser closes', () => {
    localStorage.clear();
    sessionStorage.clear();
    const store = createSessionStore('r');
    store.setPersistent?.(false);
    store.set(tokens('tab'));
    expect(localStorage.getItem('r')).toBeNull();
    expect(JSON.parse(sessionStorage.getItem('r')!).access_token).toBe('access-tab');
    // A reload of this tab finds it again.
    expect(createSessionStore('r').get()?.access_token).toBe('access-tab');

    // Remembered next time: moves to lasting storage, the tab copy goes.
    store.setPersistent?.(true);
    store.set(tokens('kept'));
    expect(JSON.parse(localStorage.getItem('r')!).access_token).toBe('access-kept');
    expect(sessionStorage.getItem('r')).toBeNull();

    store.clear();
    expect(localStorage.getItem('r')).toBeNull();
    expect(sessionStorage.getItem('r')).toBeNull();
  });
});
