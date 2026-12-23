import type {
  ContactChangeRow,
  CurrentUser,
  QueryEvent,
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

const event = (
  id: string,
  kind: QueryEvent['kind'],
  extra: Partial<QueryEvent> = {},
): QueryEvent => ({
  id,
  kind,
  body: null,
  from_status: null,
  to_status: null,
  created_at: '2026-12-10T09:00:00Z',
  actor_name: 'Sunil Patil',
  actor_role: 'PARENT',
  assigned_to: null,
  assigned_to_name: null,
  ...extra,
});

const options = () =>
  ok({
    assignees: [
      {
        profile_id: 'teacher-p1',
        full_name: 'Ravi Deshmukh',
        role: 'TEACHER',
        employee_no: 'T-001',
      },
      {
        profile_id: 'admin-p1',
        full_name: 'Asha Kulkarni',
        role: 'COLLEGE_ADMIN',
        employee_no: null,
      },
    ],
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
    // The count card; the "Not assigned" filter option has the same words.
    expect(
      screen.getByText('Not assigned', { selector: ':not(option)' }).closest('div'),
    ).toHaveTextContent(/Not assigned\s*1/);
    expect(requestsMade(fetch)).toContain(
      'GET /api/v1/staff/queries?status=active&page=1&page_size=25',
    );

    await userEvent.selectOptions(screen.getByLabelText('Assigned'), 'unassigned');
    expect(requestsMade(fetch)).toContain(
      'GET /api/v1/staff/queries?status=active&assigned=unassigned&page=1&page_size=25',
    );
  });

  it('lets an administrator assign, note and reply, keeping the history', async () => {
    startSignedIn();
    const sent: Record<string, unknown> = {};
    const history = [event('e1', 'submitted', { body: 'Neha was unwell last week.' })];
    let current = detail({ history: [...history] });
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.collegeAdmin),
      '/api/v1/staff/queries/options': options,
      'GET /api/v1/staff/queries/q-1': () => ok(current),
      'GET /api/v1/staff/queries': () => ok([], { page: 1, page_size: 25, total: 0 }),
      'POST /api/v1/staff/queries/q-1/assign': ({ body }) => {
        sent.assign = body;
        history.push(
          event('e2', 'assigned', {
            actor_name: 'Asha Kulkarni',
            assigned_to: 'teacher-p1',
            assigned_to_name: 'Ravi Deshmukh',
          }),
        );
        current = detail({
          status: 'in_progress',
          assigned_to: 'teacher-p1',
          assigned_to_name: 'Ravi Deshmukh',
          assigned_at: '2026-12-11T09:00:00Z',
          history: [...history],
        });
        return ok(current);
      },
      'POST /api/v1/staff/queries/q-1/notes': ({ body }) => {
        sent.note = body;
        history.push(
          event('e3', 'note', { actor_name: 'Asha Kulkarni', body: 'Call the father.' }),
        );
        current = { ...current, history: [...history] };
        return ok(current);
      },
      'POST /api/v1/staff/queries/q-1/respond': ({ body }) => {
        sent.respond = body;
        history.push(event('e4', 'reply', { actor_name: 'Asha Kulkarni', body: 'Leave noted.' }));
        current = {
          ...current,
          status: 'resolved',
          response: 'Leave noted.',
          history: [...history],
        };
        return ok(current);
      },
    });
    renderRoute('/queries/q-1');

    expect(await screen.findByText('Neha was unwell last week.')).toBeInTheDocument();
    expect(screen.getByText(/\+919800000001/)).toBeInTheDocument();
    // Teachers and administrators can both be chosen.
    await screen.findByRole('option', { name: 'Ravi Deshmukh (T-001)' });
    expect(
      screen.getByRole('option', { name: 'Asha Kulkarni (administrator)' }),
    ).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Answered by'), 'teacher-p1');
    await userEvent.click(screen.getByRole('button', { name: 'Save assignment' }));
    expect(await screen.findByText('In progress')).toBeInTheDocument();
    expect(sent.assign).toEqual({ assigned_to: 'teacher-p1', priority: 'normal' });
    const timeline = screen.getByRole('list', { name: 'Query history' });
    expect(within(timeline).getByText(/to Ravi Deshmukh/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Note for staff'), 'Call the father.');
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await within(timeline).findByText('Call the father.')).toBeInTheDocument();
    expect(within(timeline).getByText('Internal note')).toBeInTheDocument();
    expect(sent.note).toEqual({ note: 'Call the father.' });

    await userEvent.type(screen.getByLabelText('Reply to the sender'), 'Leave noted.');
    await userEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(await screen.findByText('Answered')).toBeInTheDocument();
    expect(sent.respond).toEqual({ response: 'Leave noted.', resolve: true });
    expect(await within(timeline).findByText('Leave noted.')).toBeInTheDocument();
    // The reply box is empty again, ready for another reply.
    expect(screen.getByLabelText('Reply to the sender')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Send another reply' })).toBeInTheDocument();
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

    const table = await screen.findByRole('table', { name: 'Change requests' });
    expect(within(table).getAllByText(/parent of Neha Patil, Rohan Patil/)).toHaveLength(2);
    await userEvent.click(within(table).getAllByRole('button', { name: 'Approve' })[0]!);
    expect(await screen.findByText('Approved')).toBeInTheDocument();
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
