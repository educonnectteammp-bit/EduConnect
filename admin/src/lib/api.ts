import { createApiClient, createSessionStore } from '@educonnect/api-client';
import { QueryClient } from '@tanstack/react-query';
import { env } from './env';
import { getInstitutionScope, setInstitutionScope } from './institutionScope';

/**
 * The signed-in staff session (tokens only; see ADR-007). Every record the app
 * shows is fetched from the API, which authorizes each request itself.
 */
export const session = createSessionStore('educonnect.staff.session');

/** The one API client for this app. */
export const api = createApiClient({
  baseUrl: env.apiBaseUrl,
  session,
  getInstitutionId: getInstitutionScope,
});

// A new sign-in starts without a chosen college.
session.subscribe((tokens) => {
  if (tokens === null) setInstitutionScope(null);
});

export const brand = { name: 'EduConnect', caption: 'Staff dashboard' } as const;

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 },
    },
  });
}
