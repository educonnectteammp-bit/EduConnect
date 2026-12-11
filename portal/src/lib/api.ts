import { ApiClientError, createApiClient, createSessionStore } from '@educonnect/api-client';
import { QueryClient } from '@tanstack/react-query';
import { env } from './env';

/**
 * The signed-in parent or student session (tokens only; see ADR-007). Every record the app
 * shows is fetched from the API, which authorizes each request itself.
 */
export const session = createSessionStore('educonnect.portal.session');

/** The one API client for this app. */
export const api = createApiClient({ baseUrl: env.apiBaseUrl, session });

export const brand = { name: 'EduConnect', caption: 'Parents & Students' } as const;

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: true,
        // Retry once on network and server errors; a 4xx (not found, not allowed) will not
        // change on a second try.
        retry: (count, error) =>
          count < 1 && !(error instanceof ApiClientError && error.status < 500),
      },
    },
  });
}
