import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { routes } from '../router';

/** Render the real route tree at a URL with a fresh query cache. */
export function renderRoute(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Stub fetch with API answers keyed by path suffix. */
export function mockApi(answers: Record<string, () => Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const match = Object.keys(answers)
      .sort((a, b) => b.length - a.length)
      .find((suffix) => url.endsWith(suffix));
    if (!match) throw new TypeError(`Unexpected request ${url}`);
    return answers[match]!();
  });
}

export const apiAnswers = {
  healthy: () =>
    json({
      success: true,
      data: {
        status: 'ok',
        service: 'educonnect-api',
        version: '0.1.0',
        environment: 'development',
        api_version: 'v1',
        time: '2026-12-04T10:00:00+00:00',
      },
      request_id: 'r1',
    }),
  ready: () =>
    json({
      success: true,
      data: {
        status: 'ready',
        checks: {
          database: { status: 'ok', server_version: '16.2', latency_ms: 4.2 },
          migrations: { status: 'ok', applied: 1, latest: '0001', pending: [] },
        },
      },
      request_id: 'r2',
    }),
  notConfigured: () =>
    json(
      {
        success: false,
        error: {
          code: 'not_ready',
          message: 'Not ready',
          details: { status: 'not_ready', checks: { database: { status: 'not_configured' } } },
        },
        request_id: 'r3',
      },
      503,
    ),
};
