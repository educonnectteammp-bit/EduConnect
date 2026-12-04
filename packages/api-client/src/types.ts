/** Response envelope used by every EduConnect API endpoint (backend/utils/responses.py). */
export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
  request_id: string | null;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export interface ApiFailure {
  success: false;
  error: ApiErrorBody;
  request_id: string | null;
}

export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

/** GET /api/v1/health */
export interface HealthStatus {
  status: 'ok';
  service: string;
  version: string;
  environment: 'development' | 'production' | 'testing';
  api_version: string;
  time: string;
}

export type CheckState = 'ok' | 'not_configured' | 'unavailable' | 'error';

export interface DependencyCheck {
  status: CheckState;
  [detail: string]: unknown;
}

/** GET /api/v1/health/ready (200 when ready, 503 with the same report when not). */
export interface ReadinessReport {
  status: 'ready' | 'not_ready';
  checks: Record<string, DependencyCheck>;
}
