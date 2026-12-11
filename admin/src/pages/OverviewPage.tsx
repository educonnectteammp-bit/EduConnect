import { useAuth, useServiceChecks } from '@educonnect/api-client/react';
import { roleLabel } from '@educonnect/screens';
import { Alert, Button, Card, CardBody, PageHeader, ServiceStatusPanel } from '@educonnect/ui';
import { GraduationCap, UserCog, Users, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { TeacherClassesCard } from './MyClassesPage';

function Shortcut({
  to,
  icon: Icon,
  title,
  text,
}: {
  to: string;
  icon: LucideIcon;
  title: string;
  text: string;
}) {
  return (
    <Link to={to} className="group block rounded-card focus-visible:outline-offset-4">
      <Card className="h-full transition-colors group-hover:border-brand-200">
        <CardBody className="flex gap-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-brand-50 text-brand-700">
            <Icon className="size-5" aria-hidden />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-ink group-hover:text-brand-800">{title}</h2>
            <p className="mt-0.5 text-sm text-ink-muted">{text}</p>
          </div>
        </CardBody>
      </Card>
    </Link>
  );
}

export function OverviewPage() {
  const { user, can, hasRole } = useAuth();
  const status = useServiceChecks(api);
  if (!user) return null;

  const firstName = user.full_name.split(/\s+/)[0];
  const where = user.institution ? ` · ${user.institution.name}` : ' · All institutions';

  return (
    <>
      <PageHeader title={`Welcome, ${firstName}`} description={`${roleLabel(user.role)}${where}`} />

      {status.health.isError ? (
        <Alert
          tone="danger"
          title="The EduConnect API cannot be reached"
          className="mb-6"
          action={
            <Button variant="secondary" size="sm" onClick={status.refresh}>
              Try again
            </Button>
          }
        >
          Staff features need the API. Check that the backend is running at the configured address.
        </Alert>
      ) : null}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {hasRole('TEACHER') ? (
          <Shortcut
            to="/classes"
            icon={GraduationCap}
            title="My classes"
            text="Divisions and subjects assigned to you, with their students."
          />
        ) : null}
        {can('students.read') ? (
          <Shortcut
            to="/students"
            icon={Users}
            title="Students"
            text={
              hasRole('TEACHER')
                ? 'Search the students in your assigned divisions.'
                : 'Search student records, enrollments and guardians.'
            }
          />
        ) : null}
        {can('users.read') ? (
          <Shortcut
            to="/users"
            icon={UserCog}
            title="Users"
            text="Accounts that can sign in, and activating or deactivating them."
          />
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {hasRole('TEACHER') ? <TeacherClassesCard /> : null}
        <ServiceStatusPanel
          description="Live checks of the API, database and schema."
          checks={status.checks}
          loading={status.loading}
          refreshing={status.refreshing}
          checkedAt={status.checkedAt}
          onRefresh={status.refresh}
          footer={
            <Link to="/system" className="font-medium text-brand-700 hover:underline">
              View details
            </Link>
          }
        />
      </div>
    </>
  );
}
