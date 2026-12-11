import { useServiceChecks } from '@educonnect/api-client/react';
import {
  Card,
  CardBody,
  CardHeader,
  DescriptionList,
  PageHeader,
  ServiceStatusPanel,
} from '@educonnect/ui';
import { api } from '../lib/api';
import { env } from '../lib/env';

export function SystemStatusPage() {
  const status = useServiceChecks(api);
  const health = status.health.data;

  return (
    <>
      <PageHeader
        title="System status"
        description="Health of the services EduConnect depends on. Checks refresh every minute."
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <ServiceStatusPanel
          checks={status.checks}
          loading={status.loading}
          refreshing={status.refreshing}
          checkedAt={status.checkedAt}
          onRefresh={status.refresh}
        />
        <Card>
          <CardHeader title="Connection" description="Where this dashboard sends its requests." />
          <CardBody className="py-1">
            <DescriptionList
              items={[
                {
                  label: 'API address',
                  value: <code className="font-mono text-xs">{api.baseUrl}</code>,
                },
                { label: 'API version', value: health?.api_version ?? '–' },
                { label: 'Server environment', value: health?.environment ?? '–' },
                { label: 'Server version', value: health?.version ?? '–' },
                { label: 'Dashboard build', value: env.mode },
              ]}
            />
          </CardBody>
        </Card>
      </div>
    </>
  );
}
