import type { ApiEnvelope, HealthStatus, ReadinessReport } from './types';

/** Error thrown for any non-success response or network failure. */
export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown;
  readonly requestId: string | null;

  constructor(
    message: string,
    options: { code: string; status: number; details?: unknown; requestId?: string | null },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = options.code;
    this.status = options.status;
    this.details = options.details;
    this.requestId = options.requestId ?? null;
  }

  /** True when the request never got an HTTP response (offline, DNS, CORS, timeout). */
  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

export interface ApiClientOptions {
  /** e.g. "http://localhost:5000" or "https://api.example.org" (no trailing /api/v1). */
  baseUrl: string;
  /** Returns the current access token; used once authentication is added. */
  getAccessToken?: () => string | null | Promise<string | null>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

export const API_PREFIX = '/api/v1';

export function createApiClient(options: ApiClientOptions) {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 15_000;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);

  async function send(path: string, init: RequestOptions = {}): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    const token = await options.getAccessToken?.();
    if (token) headers.Authorization = `Bearer ${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
    const abortFromCaller = () => controller.abort(init.signal?.reason);
    init.signal?.addEventListener('abort', abortFromCaller, { once: true });

    try {
      return await fetchImpl(`${baseUrl}${API_PREFIX}${path}`, {
        method: init.method ?? 'GET',
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: controller.signal,
      });
    } catch (cause) {
      const timedOut = cause instanceof DOMException && cause.name === 'TimeoutError';
      throw new ApiClientError(
        timedOut
          ? 'The server took too long to respond.'
          : 'Could not reach the EduConnect server. Check your connection and try again.',
        { code: timedOut ? 'timeout' : 'network_error', status: 0 },
      );
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', abortFromCaller);
    }
  }

  async function parse<T>(response: Response): Promise<ApiEnvelope<T>> {
    const requestId = response.headers.get('X-Request-ID');
    try {
      return (await response.json()) as ApiEnvelope<T>;
    } catch {
      throw new ApiClientError('The server sent a response we could not read.', {
        code: 'invalid_response',
        status: response.status,
        requestId,
      });
    }
  }

  /** Perform a request and return `data`, or throw ApiClientError. */
  async function request<T>(path: string, init?: RequestOptions): Promise<T> {
    const response = await send(path, init);
    const envelope = await parse<T>(response);
    if (response.ok && envelope.success) return envelope.data;
    if (!envelope.success) {
      throw new ApiClientError(envelope.error.message, {
        code: envelope.error.code,
        status: response.status,
        details: envelope.error.details,
        requestId: envelope.request_id,
      });
    }
    throw new ApiClientError('Unexpected response from the server.', {
      code: 'invalid_response',
      status: response.status,
      requestId: envelope.request_id,
    });
  }

  return {
    baseUrl,
    request,
    get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),

    health: (signal?: AbortSignal) => request<HealthStatus>('/health', { signal }),

    /** Readiness returns the report for both 200 (ready) and 503 (not ready). */
    async readiness(signal?: AbortSignal): Promise<ReadinessReport> {
      try {
        return await request<ReadinessReport>('/health/ready', { signal });
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 503 && isReadiness(error.details)) {
          return error.details;
        }
        throw error;
      }
    },
  };
}

function isReadiness(value: unknown): value is ReadinessReport {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    'checks' in value &&
    typeof (value as { checks: unknown }).checks === 'object'
  );
}

export type ApiClient = ReturnType<typeof createApiClient>;
