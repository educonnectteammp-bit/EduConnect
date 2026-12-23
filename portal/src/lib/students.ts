import { useAuth } from '@educonnect/api-client/react';
import { linkedStudentsQueryKey } from '@educonnect/screens';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

/**
 * The children linked to the signed-in parent. Asks nothing for a student, who has only
 * their own record. One answer is shared by every page that shows the switcher.
 */
export function useLinkedStudents() {
  const { user } = useAuth();
  return useQuery({
    queryKey: linkedStudentsQueryKey,
    queryFn: ({ signal }) => api.portal.students(signal),
    enabled: user?.role === 'PARENT',
  });
}
