import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, createApiClient } from './client';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('createApiClient', () => {
  it('prefixes /api/v1, sends JSON accept header and unwraps data', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ success: true, data: { status: 'ok' }, request_id: 'r1' }));
    const api = createApiClient({ baseUrl: 'http://api.test/', fetchImpl });

    await expect(api.health()).resolves.toEqual({ status: 'ok' });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://api.test/api/v1/health');
    expect(init.headers.Accept).toBe('application/json');
    expect(init.headers.Authorization).toBeUndefined();
  });

  it('adds the bearer token when one is available', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ success: true, data: null, request_id: null }));
    const api = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl,
      getAccessToken: () => 'tok',
    });
    await api.get('/anything');
    expect(fetchImpl.mock.calls[0]![1].headers.Authorization).toBe('Bearer tok');
  });

  it('throws ApiClientError with the server error code and request id', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(
          { success: false, error: { code: 'forbidden', message: 'No access' }, request_id: 'r2' },
          403,
        ),
      );
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl });

    const error = await api.get('/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error).toMatchObject({
      code: 'forbidden',
      status: 403,
      requestId: 'r2',
      message: 'No access',
    });
  });

  it('turns fetch failures into a network error', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl });

    const error = (await api.health().catch((e: unknown) => e)) as ApiClientError;
    expect(error.code).toBe('network_error');
    expect(error.isNetworkError).toBe(true);
  });

  it('reports unreadable responses', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('<html>oops</html>', { status: 502 }));
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl });
    await expect(api.health()).rejects.toMatchObject({
      code: 'invalid_response',
      status: 502,
      message: 'EduConnect is not available right now. Please try again in a minute.',
    });
  });

  it('returns the readiness report even when the API answers 503', async () => {
    const report = { status: 'not_ready', checks: { database: { status: 'not_configured' } } };
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse(
        {
          success: false,
          error: { code: 'not_ready', message: 'Not ready', details: report },
          request_id: 'r3',
        },
        503,
      ),
    );
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl });
    await expect(api.readiness()).resolves.toEqual(report);
  });
});

describe('admin requests', () => {
  const okEnvelope = (data: unknown, meta?: unknown) =>
    jsonResponse({ success: true, data, ...(meta ? { meta } : {}), request_id: 'r' });

  it('sends the chosen college as X-Institution-ID, but not to public endpoints', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => okEnvelope({}));
    let scope: string | null = 'inst-b';
    const api = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl,
      getInstitutionId: () => scope,
    });

    await api.admin.dashboard();
    expect(fetchImpl.mock.calls[0]![1].headers['X-Institution-ID']).toBe('inst-b');
    await api.auth.forgotPassword('a@b.test');
    expect(fetchImpl.mock.calls[1]![1].headers['X-Institution-ID']).toBeUndefined();
    scope = null;
    await api.admin.dashboard();
    expect(fetchImpl.mock.calls[2]![1].headers['X-Institution-ID']).toBeUndefined();
  });

  it('uploads import files as multipart form data', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okEnvelope({ imported: 1 }));
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl });
    await api.admin.imports.commit(new Blob(['a,b']), 'students.csv', 'valid_only', true);

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://api.test/api/v1/admin/imports/students/commit');
    expect(init.body).toBeInstanceOf(FormData);
    expect(init.headers['Content-Type']).toBeUndefined(); // the browser sets the boundary
    expect((init.body as FormData).get('mode')).toBe('valid_only');
    expect((init.body as FormData).get('confirm_warnings')).toBe('true');
  });

  it('downloads files with their server-given name and reports errors', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('enrollment_no,full_name\n', {
          headers: {
            'Content-Type': 'text/csv',
            'Content-Disposition': 'attachment; filename="template.csv"',
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { success: false, error: { code: 'forbidden', message: 'No access' }, request_id: 'r' },
          403,
        ),
      );
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl });
    const file = await api.admin.imports.template();
    expect(file.fileName).toBe('template.csv');
    expect(await file.blob.text()).toContain('enrollment_no');
    await expect(api.admin.imports.template()).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
    });
  });

  it('reads paged lists with sort and filters, and the unread count of the inbox', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(okEnvelope([{ id: 't-1' }], { page: 2, page_size: 25, total: 26 }))
      .mockResolvedValueOnce(okEnvelope([], { page: 1, page_size: 8, total: 0, unread: 3 }));
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl });
    const list = await api.admin.teachers.list({ q: 'ravi', sort: '-name', page: 2, status: '' });
    expect(fetchImpl.mock.calls[0]![0]).toBe(
      'http://api.test/api/v1/admin/teachers?q=ravi&sort=-name&page=2',
    );
    expect(list).toMatchObject({ page: 2, total: 26, items: [{ id: 't-1' }] });
    const inbox = await api.notifications.list({ unread: false });
    expect(inbox.unread).toBe(3);
  });
});

describe('request time limits', () => {
  /** A fetch that answers after `ms`, or fails when the client aborts it. */
  function slowFetch(ms: number) {
    return vi.fn().mockImplementation(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => resolve(jsonResponse({ success: true, data: { id: 'ex-1' }, request_id: 'r' })),
            ms,
          );
          init.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(init.signal.reason);
          });
        }),
    );
  }

  it('lets publishing results take longer than an ordinary request (F-1)', async () => {
    vi.useFakeTimers();
    try {
      const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl: slowFetch(20_000) });
      const ordinary = api.get('/anything').catch((e: unknown) => e);
      const publish = api.exams.admin.publish('ex-1');
      await vi.advanceTimersByTimeAsync(20_000);

      const failed = await ordinary;
      expect(failed).toBeInstanceOf(ApiClientError);
      expect((failed as ApiClientError).code).toBe('timeout');
      await expect(publish).resolves.toEqual({ id: 'ex-1' });
    } finally {
      vi.useRealTimers();
    }
  });
});
