import { createApiClient } from '@educonnect/api-client';
import { QueryClient } from '@tanstack/react-query';
import { env } from './env';

/** The one API client for this app. Authentication will supply getAccessToken. */
export const api = createApiClient({ baseUrl: env.apiBaseUrl });

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 },
    },
  });
}
