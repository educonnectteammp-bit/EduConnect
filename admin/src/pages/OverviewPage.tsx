import { useServiceChecks } from '@educonnect/api-client/react';
import { Alert, Button, PageHeader, ServiceStatusPanel } from '@educonnect/ui';
import { Link } from 'react-router';
import { api } from '../lib/api';

export function OverviewPage() {
  const status = useServiceChecks(api);
  const apiDown = status.health.isError;

  return (
    <>
      <PageHeader
        title="Overview"
        description="EduConnect staff workspace. Modules appear in the menu as each phase is delivered."
      />

      {apiDown ? (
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

      <div className="grid gap-6 lg:grid-cols-2">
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
