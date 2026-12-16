import { PendingHome, WelcomeBanner } from '@educonnect/screens';
import { useAuth } from '@educonnect/api-client/react';
import { RequireInstitution } from '../components/RequireInstitution';
import { OverviewPage } from './OverviewPage';
import { lazyPage } from '../components/lazyPage';

const DashboardPage = lazyPage(() => import('./admin/DashboardPage').then((m) => m.DashboardPage));
const TeacherDashboardPage = lazyPage(() =>
  import('./teacher/TeacherDashboardPage').then((m) => m.TeacherDashboardPage),
);

/** Administrators land on the live college dashboard; teachers on their own. */
export function HomePage() {
  const { hasRole, can, user } = useAuth();
  if (user?.limited) return <PendingHome />;
  if (hasRole('SUPER_ADMIN', 'COLLEGE_ADMIN') && can('reports.read')) {
    return (
      <RequireInstitution>
        <DashboardPage />
      </RequireInstitution>
    );
  }
  if (hasRole('TEACHER')) {
    return (
      <>
        <WelcomeBanner />
        <TeacherDashboardPage />
      </>
    );
  }
  return <OverviewPage />;
}
