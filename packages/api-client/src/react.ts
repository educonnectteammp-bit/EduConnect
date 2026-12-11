import { useQuery } from '@tanstack/react-query';
import { ApiClientError, type ApiClient } from './client';

export const queryKeys = {
  health: ['system', 'health'] as const,
  readiness: ['system', 'readiness'] as const,
};

/** Liveness of the API. Refreshes every minute while the page is open. */
export function useHealth(api: ApiClient) {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => api.health(signal),
    refetchInterval: 60_000,
  });
}

/** Database + migrations readiness (works for both 200 and 503 answers). */
export function useReadiness(api: ApiClient) {
  return useQuery({
    queryKey: queryKeys.readiness,
    queryFn: ({ signal }) => api.readiness(signal),
    refetchInterval: 60_000,
  });
}

export type ServiceState = 'ok' | 'not_configured' | 'unavailable' | 'error' | 'unknown';

export interface ServiceCheckSummary {
  id: string;
  label: string;
  state: ServiceState;
  detail?: string;
}

function describeError(error: unknown): string {
  return error instanceof ApiClientError ? error.message : 'Unexpected error.';
}

/**
 * Combines liveness and readiness into a list of checks for display
 * (structurally compatible with ServiceStatusPanel's `checks` prop).
 */
export function useServiceChecks(api: ApiClient) {
  const health = useHealth(api);
  const readiness = useReadiness(api);

  const checks: ServiceCheckSummary[] = [];

  if (health.isSuccess) {
    checks.push({
      id: 'api',
      label: 'EduConnect API',
      state: 'ok',
      detail: `Version ${health.data.version} · ${health.data.environment}`,
    });
  } else if (health.isError) {
    checks.push({
      id: 'api',
      label: 'EduConnect API',
      state: 'unavailable',
      detail: describeError(health.error),
    });
  }

  const database = readiness.data?.checks.database;
  if (database) {
    const latency = typeof database.latency_ms === 'number' ? `${database.latency_ms} ms` : null;
    const version =
      typeof database.server_version === 'string' ? `PostgreSQL ${database.server_version}` : null;
    checks.push({
      id: 'database',
      label: 'Database',
      state: database.status,
      detail:
        database.status === 'not_configured'
          ? 'DATABASE_URL is not set on the server.'
          : [version, latency].filter(Boolean).join(' · ') || undefined,
    });
  } else if (readiness.isError || health.isError) {
    checks.push({
      id: 'database',
      label: 'Database',
      state: 'unknown',
      detail: 'Cannot check the database while the API is unreachable.',
    });
  }

  const migrations = readiness.data?.checks.migrations;
  if (migrations) {
    const pending = Array.isArray(migrations.pending) ? (migrations.pending as string[]) : [];
    checks.push({
      id: 'migrations',
      label: 'Database schema',
      state: migrations.status,
      detail: pending.length
        ? `${pending.length} migration(s) pending: ${pending.join(', ')}`
        : `Up to date (latest ${String(migrations.latest ?? 'none')})`,
    });
  }

  const updatedAt = Math.max(health.dataUpdatedAt, readiness.dataUpdatedAt, health.errorUpdatedAt);

  return {
    checks,
    loading: health.isPending || readiness.isPending,
    refreshing: health.isFetching || readiness.isFetching,
    checkedAt: updatedAt ? new Date(updatedAt) : null,
    allOperational: checks.length > 0 && checks.every((check) => check.state === 'ok'),
    health,
    readiness,
    refresh: () => {
      void health.refetch();
      void readiness.refetch();
    },
  };
}

export { AuthProvider, SIGNED_OUT_BY_USER, useAuth, useAuthGate } from './auth-react';
export type { AuthContextValue, AuthProviderProps, AuthStatus, GateResult } from './auth-react';
