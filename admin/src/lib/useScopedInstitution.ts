import { useAuth } from '@educonnect/api-client/react';
import { useQuery } from '@tanstack/react-query';
import { useInstitutionScope } from './institutionScope';

/** Super administrator's current college for the page header / gate. */
export function useScopedInstitutionName(): string | null {
  const { api, hasRole } = useAuth();
  const scope = useInstitutionScope();
  const institutions = useQuery({
    queryKey: ['admin', 'institutions'],
    queryFn: ({ signal }) => api.admin.institution.list(signal),
    staleTime: 60_000,
    enabled: hasRole('SUPER_ADMIN'),
  });
  return institutions.data?.find((i) => i.id === scope)?.name ?? null;
}
