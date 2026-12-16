import type { CurrentUser, Permission, Role } from '@educonnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { session } from '../lib/api';
import { routes } from '../router';

/** Render the real route tree at a URL with a fresh query cache. */
export function renderRoute(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router };
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const ok = (data: unknown, meta?: Record<string, unknown>) =>
  json({ success: true, data, ...(meta ? { meta } : {}), request_id: 'test' });

export const fail = (status: number, code: string, message: string, details?: unknown) =>
  json({ success: false, error: { code, message, details }, request_id: 'test' }, status);

type Handler = (request: { url: URL; method: string; body: unknown }) => Response;

/**
 * Stub fetch. Keys are API paths ("/api/v1/me") optionally prefixed with a method
 * ("POST /api/v1/auth/login"); the query string is ignored when matching.
 * Returns the spy so tests can assert what was sent.
 */
export function mockApi(answers: Record<string, Handler>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href);
    const method = (init?.method ?? 'GET').toUpperCase();
    const handler = answers[`${method} ${url.pathname}`] ?? answers[url.pathname];
    if (!handler) throw new TypeError(`Unexpected request ${method} ${url.pathname}`);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    return handler({ url, method, body });
  });
}

/** Requests the stubbed fetch received, as "METHOD /path?query". */
export function requestsMade(spy: ReturnType<typeof mockApi>) {
  return spy.mock.calls.map(([input, init]) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href);
    return `${(init?.method ?? 'GET').toUpperCase()} ${url.pathname}${url.search}`;
  });
}

/** COLLEGE_ADMIN's permissions as the API reports them (services/permissions.py). */
const ADMIN_PERMISSIONS: Permission[] = [
  'academics.manage',
  'academics.read',
  'announcements.manage',
  'announcements.read',
  'attendance.correct',
  'attendance.mark',
  'attendance.read',
  'audit.read',
  'exams.manage',
  'feedback.create',
  'feedback.read',
  'feedback.respond',
  'fees.adjust',
  'fees.manage',
  'fees.read',
  'forms.manage',
  'forms.read',
  'forms.submit',
  'institutions.read',
  'marks.enter',
  'marks.publish',
  'marks.read',
  'notifications.manage',
  'notifications.read',
  'parents.manage',
  'parents.read',
  'reports.read',
  'students.manage',
  'students.read',
  'teachers.manage',
  'teachers.read',
  'users.manage',
  'users.read',
];

const INSTITUTION = { id: 'inst-a', name: 'Demo Polytechnic', code: 'DEMO-POLY' };

function makeUser(role: Role, overrides: Partial<CurrentUser> = {}): CurrentUser {
  return {
    id: `${role.toLowerCase()}-1`,
    email: `${role.toLowerCase()}@educonnect.test`,
    full_name: 'Asha Kulkarni',
    phone: null,
    role,
    status: 'active',
    last_login_at: '2026-12-01T09:00:00+00:00',
    institution: role === 'SUPER_ADMIN' ? null : INSTITUTION,
    teacher_id: role === 'TEACHER' ? 'teacher-1' : null,
    student_id: role === 'STUDENT' ? 'student-1' : null,
    parent_id: role === 'PARENT' ? 'parent-1' : null,
    permissions: [],
    email_verified: true,
    email_verified_at: '2026-01-05T09:00:00Z',
    pending_email: null,
    limited: false,
    signup: null,
    ...overrides,
  };
}

export const users = {
  superAdmin: makeUser('SUPER_ADMIN', {
    permissions: [...ADMIN_PERMISSIONS, 'institutions.manage', 'users.manage_admins'],
  }),
  collegeAdmin: makeUser('COLLEGE_ADMIN', { permissions: ADMIN_PERMISSIONS }),
  teacher: makeUser('TEACHER', {
    full_name: 'Ravi Deshmukh',
    permissions: [
      'academics.read',
      'announcements.read',
      'attendance.mark',
      'attendance.read',
      'feedback.read',
      'feedback.respond',
      'institutions.read',
      'marks.enter',
      'marks.read',
      'notifications.read',
      'reports.read',
      'students.read',
      'teachers.read',
    ],
  }),
  student: makeUser('STUDENT', { full_name: 'Neha Patil', permissions: ['students.read'] }),
  parent: makeUser('PARENT', { full_name: 'Sunil Patil', permissions: ['students.read'] }),
};

export const tokens = {
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  token_type: 'bearer' as const,
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
};

/** Start the test with a stored session; /me (stub it) decides who it is. */
export function startSignedIn() {
  session.set({ ...tokens, expires_at: Math.floor(Date.now() / 1000) + 3600 });
}

export const apiAnswers = {
  healthy: () =>
    ok({
      status: 'ok',
      service: 'educonnect-api',
      version: '0.1.0',
      environment: 'development',
      api_version: 'v1',
      time: '2026-12-04T10:00:00+00:00',
    }),
  ready: () =>
    ok({
      status: 'ready',
      checks: {
        database: { status: 'ok', server_version: '16.2', latency_ms: 4.2 },
        migrations: { status: 'ok', applied: 12, latest: '0012', pending: [] },
      },
    }),
  notConfigured: () =>
    fail(503, 'not_ready', 'Not ready', {
      status: 'not_ready',
      checks: { database: { status: 'not_configured' } },
    }),
};

/**
 * Endpoints every staff screen calls: health (status panels) and the header's
 * notification bell (an empty inbox).
 */
export const healthy = {
  '/api/v1/health': apiAnswers.healthy,
  '/api/v1/health/ready': apiAnswers.ready,
  '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 8, total: 0, unread: 0 }),
};
