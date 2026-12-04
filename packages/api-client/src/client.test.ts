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
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({ success: true, data: { status: 'ok' }, request_id: 'r1' }),
    );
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
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl, getAccessToken: () => 'tok' });
    await api.get('/anything');
    expect(fetchImpl.mock.calls[0]![1].headers.Authorization).toBe('Bearer tok');
  });

  it('throws ApiClientError with the server error code and request id', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse(
        { success: false, error: { code: 'forbidden', message: 'No access' }, request_id: 'r2' },
        403,
      ),
    );
    const api = createApiClient({ baseUrl: 'http://api.test', fetchImpl });

    const error = await api.get('/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error).toMatchObject({ code: 'forbidden', status: 403, requestId: 'r2', message: 'No access' });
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
    await expect(api.health()).rejects.toMatchObject({ code: 'invalid_response', status: 502 });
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
