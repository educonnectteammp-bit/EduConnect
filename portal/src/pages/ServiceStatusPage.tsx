import { useServiceChecks } from '@educonnect/api-client/react';
import { PageHeader, ServiceStatusPanel } from '@educonnect/ui';
import { api } from '../lib/api';

export function ServiceStatusPage() {
  const status = useServiceChecks(api);

  return (
    <>
      <PageHeader
        title="Service status"
        description="If something isn't working, check here first. Status refreshes every minute."
      />
      <ServiceStatusPanel
        checks={status.checks}
        loading={status.loading}
        refreshing={status.refreshing}
        checkedAt={status.checkedAt}
        onRefresh={status.refresh}
      />
    </>
  );
}
