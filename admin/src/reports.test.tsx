import type {
  Analytics,
  CurrentUser,
  ReportDefinition,
  ReportOptions,
  ReportResult,
} from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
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
const asAdmin = { ...healthy, '/api/v1/me': me(users.collegeAdmin) };

const CATALOGUE: ReportDefinition[] = [
  {
    key: 'students',
    title: 'Student information',
    group: 'Students',
    description: 'Students with course, class, contact details and guardians.',
    filters: ['academic_year_id', 'department_id', 'course_id', 'division_id', 'status'],
    required: [],
    statuses: ['active', 'inactive'],
  },
  {
    key: 'attendance-subject',
    title: 'Subject-wise attendance',
    group: 'Attendance',
    description: 'One subject of one class over a date range.',
    filters: ['from', 'to', 'division_id', 'subject_id'],
    required: ['division_id', 'subject_id'],
    statuses: [],
  },
];

const OPTIONS: ReportOptions = {
  academic_years: [{ id: 'y-1', label: '2026-27', is_current: true }],
  departments: [{ id: 'd-1', name: 'Computer Engineering', code: 'CE' }],
  courses: [{ id: 'c-1', code: 'CO', name: 'Computer Engineering', department_id: 'd-1' }],
  semesters: [
    {
      id: 's-3',
      number: 3,
      name: null,
      course_id: 'c-1',
      course_code: 'CO',
      academic_year_id: 'y-1',
      academic_year: '2026-27',
      is_current: true,
    },
  ],
  divisions: [{ id: 'div-a', code: 'CO3-A', name: 'A', semester_id: 's-3' }],
  subjects: [
    { id: 'sub-dsu', code: 'DSU', name: 'Data Structures', course_id: 'c-1', semester_number: 3 },
  ],
  examinations: [],
  forms: [],
  notification_types: [{ value: 'fee_due', label: 'Fee deadline approaches' }],
  delivery_statuses: ['delivered', 'failed'],
  channels: ['email', 'whatsapp'],
};

const result = (overrides: Partial<ReportResult> = {}): ReportResult => ({
  key: 'attendance-subject',
  title: 'Subject-wise attendance',
  institution_id: 'inst-1',
  generated_on: '2026-12-11',
  filters: { division_id: 'div-a', subject_id: 'sub-dsu' },
  summary: { rows: 2 },
  truncated: false,
  table: {
    title: 'Subject-wise attendance',
    subtitle: ['Demo College', 'Filters: Division CO3-A; DSU Data Structures'],
    columns: ['Roll', 'Student', 'Percentage'],
    rows: [
      [1, 'Neha Patil', '100.00'],
      [2, 'Rohan Patil', '40.00'],
    ],
  },
  ...overrides,
});

describe('reports', () => {
  it('lists the reports by group', async () => {
    startSignedIn();
    mockApi({ ...asAdmin, '/api/v1/reports': () => ok(CATALOGUE) });
    renderRoute('/reports');

    const attendance = await screen.findByRole('region', { name: 'Attendance' });
    expect(
      within(attendance).getByRole('link', { name: /Subject-wise attendance/ }),
    ).toHaveAttribute('href', '/reports/attendance-subject');
    expect(screen.getByRole('region', { name: 'Students' })).toBeInTheDocument();
  });

  it('asks for the required filters, runs the report and downloads it', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/reports': () => ok(CATALOGUE),
      '/api/v1/reports/options': () => ok(OPTIONS),
      '/api/v1/reports/attendance-subject': ({ url }) =>
        url.searchParams.get('format') === 'csv'
          ? new Response('Roll,Student\n1,Neha Patil\n', {
              headers: {
                'Content-Type': 'text/csv',
                'Content-Disposition': 'attachment; filename="attendance-subject.csv"',
              },
            })
          : ok(result()),
    });
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => undefined;
    renderRoute('/reports/attendance-subject');

    expect(
      await screen.findByText(/Choose division and subject, then run the report/),
    ).toBeInTheDocument();
    // Only this report's filters are offered.
    const form = screen.getByRole('form', { name: 'Report filters' });
    expect(within(form).queryByLabelText('Department')).toBeNull();
    expect(
      requestsMade(fetch).some((r) => r.startsWith('GET /api/v1/reports/attendance-subject')),
    ).toBe(false);

    await userEvent.selectOptions(within(form).getByLabelText('Division'), 'div-a');
    await userEvent.selectOptions(within(form).getByLabelText('Subject'), 'sub-dsu');
    await userEvent.click(screen.getByRole('button', { name: 'Run report' }));

    expect(await screen.findByRole('cell', { name: 'Rohan Patil' })).toBeInTheDocument();
    expect(screen.getByText('Filters: Division CO3-A; DSU Data Structures')).toBeInTheDocument();
    expect(requestsMade(fetch)).toContain(
      'GET /api/v1/reports/attendance-subject?division_id=div-a&subject_id=sub-dsu',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() =>
      expect(requestsMade(fetch)).toContain(
        'GET /api/v1/reports/attendance-subject?division_id=div-a&subject_id=sub-dsu&format=csv',
      ),
    );
  });

  it('shows the server’s filter errors next to the field', async () => {
    startSignedIn();
    mockApi({
      ...asAdmin,
      '/api/v1/reports': () => ok(CATALOGUE),
      '/api/v1/reports/options': () => ok(OPTIONS),
      '/api/v1/reports/attendance-subject': () =>
        fail(422, 'validation_error', 'Check the form.', {
          to: ['The end date is before the start date.'],
        }),
    });
    renderRoute(
      '/reports/attendance-subject?division_id=div-a&subject_id=sub-dsu&from=2026-12-10&to=2026-12-01',
    );

    expect(await screen.findByText('The end date is before the start date.')).toBeInTheDocument();
    expect(screen.getByText('The report could not be run')).toBeInTheDocument();
  });

  it('is for administrators only', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.teacher) });
    renderRoute('/reports');
    expect(
      await screen.findByRole('heading', { name: /permission|not allowed|access/i }),
    ).toBeInTheDocument();
  });
});

const ANALYTICS: Analytics = {
  range: { from: '2026-09-13', to: '2026-12-11' },
  filters: {},
  enrollment: {
    total: 3,
    active: 3,
    by_status: { active: 3 },
    by_department: [{ id: 'd-1', name: 'Computer Engineering', students: 3 }],
    by_course: [{ code: 'CO', name: 'Computer Engineering', students: 3 }],
    by_semester: [{ course_code: 'CO', semester: 3, students: 3 }],
    by_admission_year: [{ year: 2025, students: 3 }],
  },
  attendance: {
    threshold: 75,
    leave_policy: 'exclude',
    overall: 72.5,
    trend: [
      { week: '2026-11-30', percentage: 80, marked: 20 },
      { week: '2026-12-07', percentage: 65, marked: 20 },
    ],
  },
  shortages: {
    students: 1,
    overall: 1,
    by_subject: [{ code: 'DSU', name: 'Data Structures', students: 1 }],
  },
  fees: {
    collected: 7500,
    by_month: [{ month: '2026-12', amount: 7500 }],
    by_method: [{ method: 'cash', label: 'Cash', amount: 7500 }],
    assigned: 45000,
    paid: 7500,
    outstanding: 37500,
    overdue: 0,
    defaulters: 0,
  },
  examinations: { examinations: [] },
  forms: { open_forms: 1, assigned: 3, incomplete: 2, overdue: 0, forms: [] },
  notifications: {
    totals: { sent: 8, failed: 2, pending: 0, skipped: 1 },
    success_rate: 80,
    by_channel: [
      { channel: 'email', sent: 6, failed: 1, pending: 0, skipped: 0 },
      { channel: 'whatsapp', sent: 2, failed: 1, pending: 0, skipped: 1 },
    ],
    daily: [],
  },
  departments: [
    {
      id: 'd-1',
      name: 'Computer Engineering',
      code: 'CE',
      students: 3,
      attendance_percentage: 72.5,
      short_students: 1,
      collected: 7500,
      outstanding: 37500,
      pass_rate: null,
    },
  ],
};

describe('analytics', () => {
  it('shows the figures the API computes and filters by department', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/reports/options': () => ok(OPTIONS),
      '/api/v1/analytics': () => ok(ANALYTICS),
    });
    renderRoute('/analytics');

    expect(await screen.findByText('72.5%', { selector: 'p, dd, span, div' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Attendance by week' })).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: /Computer Engineering: 3/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Email, Failed: 1')).toBeInTheDocument();
    expect(screen.getByText('No results published in this period')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Department-wise statistics' });
    expect(within(table).getByRole('cell', { name: '₹37,500' })).toBeInTheDocument();
    // The chart links to the report behind it.
    expect(screen.getAllByRole('link', { name: /^Shortage report/ })[0]).toHaveAttribute(
      'href',
      '/reports/attendance-shortage',
    );

    await userEvent.click(screen.getAllByRole('button', { name: 'Show table' })[0]!);
    expect(screen.getByRole('table', { name: 'Attendance by week' })).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Department'), 'd-1');
    await waitFor(() =>
      expect(requestsMade(fetch)).toContain('GET /api/v1/analytics?department_id=d-1'),
    );
  });

  it('is for administrators only', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.teacher) });
    renderRoute('/analytics');
    expect(
      await screen.findByRole('heading', { name: /permission|not allowed|access/i }),
    ).toBeInTheDocument();
  });
});
