import { RefreshCw, Activity } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge, type Tone } from './Badge';
import { Button } from './Button';
import { Card, CardBody, CardHeader } from './Card';
import { Spinner } from './Spinner';

export type ServiceCheckState = 'ok' | 'not_configured' | 'unavailable' | 'error' | 'unknown';

export interface ServiceCheck {
  id: string;
  label: string;
  state: ServiceCheckState;
  detail?: ReactNode;
}

const stateLabel: Record<ServiceCheckState, string> = {
  ok: 'Operational',
  not_configured: 'Not configured',
  unavailable: 'Unavailable',
  error: 'Needs attention',
  unknown: 'Unknown',
};

const stateTone: Record<ServiceCheckState, Tone> = {
  ok: 'success',
  not_configured: 'warning',
  unavailable: 'danger',
  error: 'danger',
  unknown: 'neutral',
};

export interface ServiceStatusPanelProps {
  title?: string;
  description?: string;
  checks: ServiceCheck[];
  loading?: boolean;
  refreshing?: boolean;
  checkedAt?: Date | null;
  onRefresh?: () => void;
  footer?: ReactNode;
}

/** Presentational list of service checks; data comes from the app (useHealth/useReadiness). */
export function ServiceStatusPanel({
  title = 'Service status',
  description,
  checks,
  loading = false,
  refreshing = false,
  checkedAt,
  onRefresh,
  footer,
}: ServiceStatusPanelProps) {
  return (
    <Card>
      <CardHeader
        icon={Activity}
        tone="success"
        title={title}
        description={description}
        actions={
          onRefresh ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={onRefresh}
              loading={refreshing}
              leadingIcon={<RefreshCw className="size-4" aria-hidden />}
            >
              Refresh
            </Button>
          ) : null
        }
      />
      <CardBody className="py-2">
        {loading ? (
          <div className="flex items-center gap-3 py-4 text-sm text-ink-muted">
            <Spinner size="sm" label={null} /> Checking services…
          </div>
        ) : (
          <ul className="divide-y divide-line" aria-label="Service status">
            {checks.map((check) => (
              <li key={check.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{check.label}</p>
                  {check.detail ? <p className="text-xs text-ink-muted">{check.detail}</p> : null}
                </div>
                <Badge tone={stateTone[check.state]} dot>
                  {stateLabel[check.state]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {checkedAt || footer ? (
          <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-3 pb-2 text-xs text-ink-faint">
            {checkedAt ? <span>Last checked {checkedAt.toLocaleTimeString()}</span> : <span />}
            {footer}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
