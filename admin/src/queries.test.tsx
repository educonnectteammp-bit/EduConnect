import type {
  ContactChangeRow,
  CurrentUser,
  StaffQuery,
  StaffQueryDetail,
} from '@educonnect/api-client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  fail,
  healthy,
  mockApi,
  ok,
  renderRoute,
  requestsMade,
  startSignedIn,
  users,
} from './test/render';

const me = (user: CurrentUser) => () => ok(user);

const row = (overrides: Partial<StaffQuery> = {}): StaffQuery => ({
  id: 'q-1',
  category: 'attendance',
  category_label: 'Attendance',
  subject: 'Missed lectures',
  message: 'Neha was unwell last week.',
  priority: 'normal',
  status: 'open',
  response: null,
  responded_at: null,
  responded_by_name: null,
  resolved_at: null,
  closed_at: null,
  created_at: '2026-12-10T09:00:00Z',
  updated_at: '2026-12-10T09:00:00Z',
  submitted_by: 'parent-profile-1',
  submitted_by_name: 'Sunil Patil',
  submitted_by_role: 'PARENT',
  student_id: 'stu-1',
  student_name: 'Neha Patil',
  enrollment_no: '2501001',
  relationship: 'father',
  assigned_to: null,
  assigned_to_name: null,
  assigned_at: null,
  ...overrides,
});

const detail = (overrides: Partial<StaffQueryDetail> = {}): StaffQueryDetail => ({
  ...row(),
  can_assign: true,
  can_respond: true,
  guardians: [
    { full_name: 'Sunil Patil', relationship: 'father', phone: '+919800000001', email: null },
  ],
  ...overrides,
});

const options = () =>
  ok({
    teachers: [{ profile_id: 'teacher-p1', full_name: 'Ravi Deshmukh', employee_no: 'T-001' }],
    categories: [{ value: 'attendance', label: 'Attendance' }],
    statuses: ['open', 'in_progress', 'resolved', 'closed'],
    priorities: ['low', 'normal', 'high'],
  });

describe('queries', () => {
  it('shows the office queue with counts and filters', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.collegeAdmin),
      '/api/v1/staff/queries/options': options,
      '/api/v1/staff/queries': () =>
        ok([row()], {
          page: 1,
          page_size: 25,
          total: 1,
          counts: { open: 1, in_progress: 0, unassigned: 1 },
        }),
    });
    renderRoute('/queries');

    const table = await screen.findByRole('table', { name: 'Queries' });
    expect(within(table).getByRole('link', { name: 'Missed lectures' })).toHaveAttribute(
      'href',
      '/queries/q-1',
    );
    expect(within(table).getByText(/Father of Neha Patil/)).toBeInTheDocument();
    expect(screen.getByText('1 not assigned')).toBeInTheDocument();
    expect(requestsMade(fetch)).toContain(
      'GET /api/v1/staff/queries?status=active&page=1&page_size=25',
    );

    await userEvent.selectOptions(screen.getByLabelText('Assigned'), 'unassigned');
    expect(requestsMade(fetch)).toContain(
      'GET /api/v1/staff/queries?status=active&assigned=unassigned&page=1&page_size=25',
    );
  });

  it('lets an administrator assign a query to a teacher and reply', async () => {
    startSignedIn();
    const sent: Record<string, unknown> = {};
    let current = detail();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.collegeAdmin),
      '/api/v1/staff/queries/options': options,
      'GET /api/v1/staff/queries/q-1': () => ok(current),
      'GET /api/v1/staff/queries': () => ok([], { page: 1, page_size: 25, total: 0 }),
      'POST /api/v1/staff/queries/q-1/assign': ({ body }) => {
        sent.assign = body;
        current = detail({
          status: 'in_progress',
          assigned_to: 'teacher-p1',
          assigned_to_name: 'Ravi Deshmukh',
          assigned_at: '2026-12-11T09:00:00Z',
        });
        return ok(current);
      },
      'POST /api/v1/staff/queries/q-1/respond': ({ body }) => {
        sent.respond = body;
        current = { ...current, status: 'resolved', response: 'Leave noted.' };
        return ok(current);
      },
    });
    renderRoute('/queries/q-1');

    expect(await screen.findByText('Neha was unwell last week.')).toBeInTheDocument();
    expect(screen.getByText(/\+919800000001/)).toBeInTheDocument();
    await screen.findByRole('option', { name: 'Ravi Deshmukh (T-001)' });
    await userEvent.selectOptions(screen.getByLabelText('Teacher who answers'), 'teacher-p1');
    await userEvent.click(screen.getByRole('button', { name: 'Save assignment' }));
    expect(await screen.findByText('In progress')).toBeInTheDocument();
    expect(sent.assign).toEqual({ assigned_to: 'teacher-p1', priority: 'normal' });

    await userEvent.type(screen.getByLabelText('Reply to the sender'), 'Leave noted.');
    await userEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(await screen.findByText('Answered')).toBeInTheDocument();
    expect(sent.respond).toEqual({ response: 'Leave noted.', resolve: true });
  });

  it('shows teachers only their assigned queries, without assignment controls', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.teacher),
      '/api/v1/staff/queries': () =>
        ok([], { page: 1, page_size: 25, total: 0, counts: { open: 0, in_progress: 0 } }),
      'GET /api/v1/staff/queries/q-2': () => fail(404, 'not_found', 'Query not found.'),
    });
    renderRoute('/queries');

    expect(
      await screen.findByRole('heading', { name: 'Queries assigned to me' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Every query has been answered.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Assigned')).toBeNull();
    // Teachers never load the list of teachers (an administrator-only endpoint).
    expect(requestsMade(fetch).some((r) => r.includes('/staff/queries/options'))).toBe(false);
  });
});

const request = (overrides: Partial<ContactChangeRow> = {}): ContactChangeRow => ({
  id: 'ccr-1',
  field: 'email',
  old_value: 'parent1@example.test',
  new_value: 'new@example.test',
  note: 'Old mailbox closed',
  status: 'pending',
  created_at: '2026-12-11T09:00:00Z',
  decided_at: null,
  decision_note: null,
  decided_by_name: null,
  parent_id: 'par-1',
  parent_name: 'Sunil Patil',
  phone: '+919800000001',
  children: 'Neha Patil, Rohan Patil',
  ...overrides,
});

describe('email change requests', () => {
  it('approves a request and requires a reason to reject one', async () => {
    startSignedIn();
    let decided: string | null = null;
    let rejectBody: unknown;
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.collegeAdmin),
      'GET /api/v1/admin/contact-requests': () =>
        ok(
          decided === 'approved'
            ? [request({ id: 'ccr-2', parent_name: 'Meena Patil', parent_id: 'par-2' })]
            : [request(), request({ id: 'ccr-2', parent_name: 'Meena Patil', parent_id: 'par-2' })],
          { page: 1, page_size: 25, total: 2, pending: 2 },
        ),
      'POST /api/v1/admin/contact-requests/ccr-1/approve': () => {
        decided = 'approved';
        return ok(request({ status: 'approved' }));
      },
      'POST /api/v1/admin/contact-requests/ccr-2/reject': ({ body }) => {
        rejectBody = body;
        const note = (body as { note?: string }).note;
        if (!note)
          return fail(422, 'validation_error', 'Check the form.', {
            note: ['Give a reason.'],
          });
        return ok(request({ id: 'ccr-2', status: 'rejected' }));
      },
    });
    renderRoute('/contact-requests');

    const table = await screen.findByRole('table', { name: 'Email change requests' });
    expect(within(table).getAllByText(/parent of Neha Patil, Rohan Patil/)).toHaveLength(2);
    await userEvent.click(within(table).getAllByRole('button', { name: 'Approve' })[0]!);
    expect(await screen.findByText('Email changed')).toBeInTheDocument();
    expect(requestsMade(fetch)).toContain('POST /api/v1/admin/contact-requests/ccr-1/approve');

    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    await userEvent.click(screen.getByRole('button', { name: 'Reject request' }));
    expect(await screen.findByText('Give a reason.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Reason/), 'Please call the office');
    await userEvent.click(screen.getByRole('button', { name: 'Reject request' }));
    expect(await screen.findByText('Request rejected')).toBeInTheDocument();
    expect(rejectBody).toEqual({ note: 'Please call the office' });
  });

  it('is not available to teachers', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.teacher) });
    renderRoute('/contact-requests');
    expect(
      await screen.findByRole('heading', { name: /permission|not allowed|access/i }),
    ).toBeInTheDocument();
  });
});
