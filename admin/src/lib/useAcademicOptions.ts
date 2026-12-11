import { useAuth } from '@educonnect/api-client/react';
import { useQuery } from '@tanstack/react-query';

export const academicOptionsKey = ['admin', 'academics', 'options'] as const;

/** Dropdown data shared by the academic forms and filters. */
export function useAcademicOptions(enabled = true) {
  const { api } = useAuth();
  return useQuery({
    queryKey: academicOptionsKey,
    queryFn: ({ signal }) => api.admin.academics.options(signal),
    staleTime: 60_000,
    enabled,
  });
}
