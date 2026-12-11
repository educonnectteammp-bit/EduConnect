import { useAuth } from '@educonnect/api-client/react';
import { EmptyState } from '@educonnect/ui';
import { Building2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Outlet } from 'react-router';
import { useInstitutionScope } from '../lib/institutionScope';

/**
 * College data screens need a college. College administrators always have theirs;
 * a super administrator first picks one (header switcher or the Colleges page).
 */
export function RequireInstitution({ children }: { children?: ReactNode }) {
  const { hasRole } = useAuth();
  const scope = useInstitutionScope();
  if (hasRole('SUPER_ADMIN') && !scope) {
    return (
      <EmptyState
        icon={<Building2 className="size-5" aria-hidden />}
        title="Choose a college first"
        description="As a platform administrator you manage one college at a time. Pick it with the college button in the top bar."
        action={
          <Link to="/colleges" className="text-sm font-medium text-brand-700 hover:underline">
            See all colleges
          </Link>
        }
      />
    );
  }
  return <>{children ?? <Outlet />}</>;
}
