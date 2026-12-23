import type { DashboardStats, ImportReport } from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { setInstitutionScope } from './lib/institutionScope';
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

const asAdmin = { ...healthy, '/api/v1/me': () => ok(users.collegeAdmin) };
const page = (items: unknown[], total = items.length, pageNo = 1) =>
  ok(items, { page: pageNo, page_size: 25, total });

const OPTIONS = {
  departments: [{ id: 'dep-1', name: 'Computer Engineering', code: 'CO' }],
  courses: [
    {
      id: 'c-1',
      name: 'Diploma in Computer Engineering',
      code: 'CO-DIP',
      duration_semesters: 6,
      department_id: 'dep-1',
    },
  ],
  academic_years: [
    {
      id: 'y-1',
      label: '2026-27',
      is_current: true,
      starts_on: '2026-06-15',
      ends_on: '2027-05-31',
    },
  ],
  semesters: [
    {
      id: 's-3',
      number: 3,
      name: 'Semester 3',
      is_current: true,
      course_id: 'c-1',
      academic_year_id: 'y-1',
      academic_year: '2026-27',
      course_code: 'CO-DIP',
    },
  ],
  divisions: [
    {
      id: 'd-a',
      name: 'A',
      code: 'CO3-A',
      semester_id: 's-3',
      course_id: 'c-1',
      semester_number: 3,
      academic_year: '2026-27',
    },
  ],
  subjects: [
    {
      id: 'sub-1',
      code: 'DSU',
      name: 'Data Structures',
      course_id: 'c-1',
      semester_number: 3,
      subject_type: 'theory',
    },
  ],
};

const department = (id: string, name: string, code: string) => ({
  id,
  name,
  code,
  course_count: 1,
  teacher_count: 2,
  created_at: '2026-06-01T00:00:00+00:00',
  updated_at: '2026-06-01T00:00:00+00:00',
});

/** Paths and queries the app requested. */
const calls = (spy: ReturnType<typeof mockApi>) => requestsMade(spy);

/** Body of the last request to a path (JSON or FormData). */
function lastBody(spy: ReturnType<typeof mockApi>, method: string, path: string) {
  const call = [...spy.mock.calls].reverse().find(([input, init]) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return (init?.method ?? 'GET') === method && new URL(href).pathname === path;
  });
  const body = call?.[1]?.body;
  return typeof body === 'string' ? (JSON.parse(body) as Record<string, unknown>) : body;
}

function headerOf(spy: ReturnType<typeof mockApi>, path: string, name: string) {
  const call = spy.mock.calls.find(([input]) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return new URL(href).pathname === path;
  });
  return (call?.[1]?.headers as Record<string, string> | undefined)?.[name];
}

afterEach(() => setInstitutionScope(null));

// ------------------------------------------------------------- dashboard

const STATS: DashboardStats = {
  generated_at: '2026-12-05T04:30:00+00:00',
  timezone: 'Asia/Kolkata',
  today: '2026-12-05',
  settings: { attendance_threshold: 75, fee_reminder_days: 7, exam_lookahead_days: 30 },
  people: {
    students: 412,
    students_inactive: 3,
    teachers: 37,
    parents: 388,
    parents_with_login: 120,
    departments: 6,
  },
  attendance_today: { sessions: 14, marked: 200, present: 181, absent: 19, percentage: 90.5 },
  low_attendance: { students: 23, students_with_attendance: 390 },
  fees: {
    pending_count: 51,
    pending_amount: 612500,
    overdue_count: 4,
    upcoming_count: 1,
    upcoming: [
      {
        fee_structure_id: 'f-1',
        name: 'Semester 3 tuition fee',
        due_date: '2026-12-10',
        students: 40,
        outstanding: 450000,
      },
    ],
  },
  examinations: {
    upcoming_count: 1,
    upcoming: [
      {
        id: 'e-1',
        name: 'Unit Test 1',
        exam_type: 'unit_test',
        exam_type_name: 'Unit Test',
        starts_on: '2026-12-15',
        ends_on: null,
        status: 'scheduled',
        semester_number: 3,
        course_code: 'CO-DIP',
      },
    ],
  },
  forms: { incomplete: 17, overdue: 2 },
  notifications: { total: 960, failed: 8, pending: 5, failed_attempts: 11 },
  attendance_trend: [
    { date: '2026-12-03', marked: 100, present: 80 },
    { date: '2026-12-04', marked: 0, present: 0 },
    { date: '2026-12-05', marked: 200, present: 181 },
  ],
};

describe('admin dashboard', () => {
  it('shows the statistics the API returns', async () => {
    startSignedIn();
    mockApi({ ...asAdmin, '/api/v1/admin/dashboard': () => ok(STATS) });
    renderRoute('/');

    const students = await screen.findByRole('link', { name: /Students\s*412/ });
    expect(students).toHaveAttribute('href', '/students');
    expect(screen.getByText('90.5%')).toBeInTheDocument();
    expect(screen.getByText('181 present, 19 absent')).toBeInTheDocument();
    expect(screen.getByText('Below 75% attendance')).toBeInTheDocument();
    expect(screen.getByText('₹6,12,500')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Failed notifications.*8/ })).toBeInTheDocument();
    expect(screen.getByText('Semester 3 tuition fee')).toBeInTheDocument();
    expect(screen.getByText('Unit Test 1')).toBeInTheDocument();
    // Chart: one labelled bar per day, unmarked days said so; the table view has the same data.
    expect(
      screen.getByRole('button', { name: /5 Dec: 90.5% \(181 of 200 present\)/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /4 Dec: not marked/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show table' }));
    expect(
      within(screen.getByRole('table', { name: 'Daily attendance' })).getByText('80%'),
    ).toBeInTheDocument();
  });

  it('lists recent changes without sign-ins, and keeps working when another card fails', async () => {
    startSignedIn();
    const entry = (id: string, action: string, actor_name: string) => ({
      id,
      action,
      actor_name,
      occurred_at: '2026-12-05T10:00:00+05:30',
      outcome: 'success',
      entity_type: null,
      entity_id: null,
      actor_role: 'COLLEGE_ADMIN',
      actor_id: null,
      actor_email: null,
      ip_address: null,
      user_agent: null,
      metadata: {},
      request_id: null,
    });
    mockApi({
      ...asAdmin,
      '/api/v1/admin/dashboard': () => ok(STATS),
      '/api/v1/admin/audit-logs': () =>
        page([
          entry('a1', 'auth.login', 'Ravi Kulkarni'),
          entry('a2', 'exam.results_published', 'Meena Shah'),
        ]),
      '/api/v1/admin/notifications/deliveries': () => fail(500, 'internal_error', 'Try later.'),
    });
    renderRoute('/');

    expect(await screen.findByText('Exam: results published')).toBeInTheDocument();
    expect(screen.getByText(/Meena Shah/)).toBeInTheDocument();
    expect(screen.queryByText(/Ravi Kulkarni/)).not.toBeInTheDocument();
    const messages = screen
      .getByRole('heading', { name: 'Recent notifications' })
      .closest('section')!;
    expect(await within(messages).findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByText('90.5%')).toBeInTheDocument();
  });

  it('shows an error with a retry when the statistics fail to load', async () => {
    startSignedIn();
    let attempts = 0;
    mockApi({
      ...asAdmin,
      '/api/v1/admin/dashboard': () =>
        ++attempts === 1 ? fail(500, 'internal_error', 'Something went wrong.') : ok(STATS),
    });
    renderRoute('/');
    expect(await screen.findByText('The dashboard could not be loaded')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('90.5%')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------- academic CRUD

describe('academic structure', () => {
  it('lists, sorts, searches and pages departments through the API', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/admin/academics/options': () => ok(OPTIONS),
      '/api/v1/admin/academics/departments': ({ url }) =>
        url.searchParams.get('page') === '2'
          ? page([department('dep-26', 'Zoology', 'ZO')], 26, 2)
          : page([department('dep-1', 'Computer Engineering', 'CO')], 26),
    });
    const { router } = renderRoute('/academics/departments');

    expect(await screen.findByText('Computer Engineering')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Name' }));
    await waitFor(() => expect(router.state.location.search).toContain('sort=-name'));
    expect(calls(fetch)).toContain(
      'GET /api/v1/admin/academics/departments?sort=-name&page=1&page_size=25',
    );
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );

    await userEvent.type(screen.getByLabelText('Search departments'), 'comp');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() =>
      expect(calls(fetch)).toContain(
        'GET /api/v1/admin/academics/departments?q=comp&sort=-name&page=1&page_size=25',
      ),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Zoology')).toBeInTheDocument();
    expect(screen.getByText('Showing 26–26 of 26')).toBeInTheDocument();
  });

  it('creates a department and shows a duplicate code on its field', async () => {
    startSignedIn();
    let created = false;
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/admin/academics/options': () => ok(OPTIONS),
      '/api/v1/admin/academics/departments': () =>
        page(created ? [department('dep-2', 'Mechanical', 'ME')] : []),
      'POST /api/v1/admin/academics/departments': ({ body }) => {
        if ((body as { code: string }).code === 'CO') {
          return fail(409, 'duplicate', 'That code is already used.', {
            code: ['Another department already uses this code.'],
          });
        }
        created = true;
        return ok(department('dep-2', 'Mechanical', 'ME'), undefined);
      },
    });
    renderRoute('/academics/departments');

    expect(await screen.findByText('No departments yet')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Add department' })[0]!);
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Mechanical');
    await userEvent.type(within(dialog).getByLabelText(/^Code/), 'CO');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create department' }));
    expect(
      await within(dialog).findByText('Another department already uses this code.'),
    ).toBeInTheDocument();

    await userEvent.clear(within(dialog).getByLabelText(/^Code/));
    await userEvent.type(within(dialog).getByLabelText(/^Code/), 'ME');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create department' }));
    expect(await screen.findByText('Department created')).toBeInTheDocument();
    expect(lastBody(fetch, 'POST', '/api/v1/admin/academics/departments')).toEqual({
      name: 'Mechanical',
      code: 'ME',
    });
    expect(await screen.findByRole('cell', { name: 'Mechanical' })).toBeInTheDocument();
  });

  it('asks before deleting and explains why a department in use is kept', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/admin/academics/options': () => ok(OPTIONS),
      '/api/v1/admin/academics/departments': () =>
        page([department('dep-1', 'Computer Engineering', 'CO')]),
      'DELETE /api/v1/admin/academics/departments/dep-1': () =>
        fail(409, 'in_use', 'This department is in use.', {
          reasons: ['It still has courses. Move or delete them first.'],
        }),
    });
    renderRoute('/academics/departments');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete Computer Engineering' }),
    );
    expect(calls(fetch).some((c) => c.startsWith('DELETE'))).toBe(false);
    const confirm = await screen.findByRole('dialog', { name: 'Delete department?' });
    await userEvent.click(
      within(confirm).getByRole('button', { name: 'Delete Computer Engineering' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('It still has courses');
    expect(calls(fetch)).toContain('DELETE /api/v1/admin/academics/departments/dep-1');
  });
});

// --------------------------------------------------------------- people

describe('students', () => {
  it('filters the list by course and status', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/admin/academics/options': () => ok(OPTIONS),
      '/api/v1/students': () => page([]),
    });
    renderRoute('/students');
    await screen.findByText('No students yet');
    await userEvent.selectOptions(screen.getByLabelText('Course'), 'c-1');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'suspended');
    await waitFor(() =>
      expect(calls(fetch)).toContain(
        'GET /api/v1/students?sort=name&page=1&page_size=25&course_id=c-1&status=suspended',
      ),
    );
    expect(await screen.findByText('No students match these filters')).toBeInTheDocument();
  });

  it('warns about a possible duplicate and saves only when confirmed', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/admin/academics/options': () => ok(OPTIONS),
      '/api/v1/students': () => page([]),
      'POST /api/v1/admin/students': ({ body }) =>
        (body as { confirm_duplicate: boolean }).confirm_duplicate
          ? ok({ id: 'stu-new' })
          : fail(
              409,
              'possible_duplicate',
              'A student with the same name and date of birth already exists.',
              {
                matches: [
                  {
                    id: 'stu-1',
                    enrollment_no: '2501001',
                    full_name: 'Neha Patil',
                    date_of_birth: '2008-06-01',
                    status: 'active',
                  },
                ],
              },
            ),
      '/api/v1/students/stu-new': () => fail(404, 'not_found', 'gone'),
      '/api/v1/admin/students/stu-new/history': () => fail(404, 'not_found', 'gone'),
    });
    const { router } = renderRoute('/students');
    await userEvent.click((await screen.findAllByRole('button', { name: 'Add student' }))[0]!);
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Enrollment no/), '2502001');
    await userEvent.type(within(dialog).getByLabelText(/Full name/), 'Neha Patil');
    await userEvent.selectOptions(within(dialog).getByLabelText(/Course/), 'c-1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create student' }));

    expect(await within(dialog).findByText('This may be a duplicate')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Neha Patil' })).toHaveAttribute(
      'href',
      '/students/stu-1',
    );
    expect(lastBody(fetch, 'POST', '/api/v1/admin/students')).toMatchObject({
      confirm_duplicate: false,
    });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/students/stu-new'));
    expect(lastBody(fetch, 'POST', '/api/v1/admin/students')).toMatchObject({
      enrollment_no: '2502001',
      full_name: 'Neha Patil',
      course_id: 'c-1',
      confirm_duplicate: true,
      create_login: false,
    });
  });
});

describe('teachers', () => {
  it('creates a teacher, reports the invitation and opens their page', async () => {
    startSignedIn();
    const teacher = {
      id: 't-9',
      employee_no: 'EMP-9',
      designation: null,
      qualification: null,
      joined_on: null,
      status: 'active',
      department_id: null,
      department_name: null,
      profile_id: 'p-9',
      full_name: 'Meera Joshi',
      email: 'meera@college.edu',
      phone: null,
      account_status: 'invited',
      last_login_at: null,
      created_at: '2026-12-05T00:00:00+00:00',
      assignment_count: 0,
      assignments: [],
      granted_permissions: [],
      invite_sent: true,
    };
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/admin/academics/options': () => ok(OPTIONS),
      '/api/v1/admin/teachers': () => page([]),
      'POST /api/v1/admin/teachers': () => ok(teacher),
      '/api/v1/admin/teachers/t-9': () => ok(teacher),
      '/api/v1/admin/users/p-9/permissions': () =>
        ok({
          profile_id: 'p-9',
          role: 'TEACHER',
          granted: [],
          grantable: ['forms.manage', 'announcements.manage'],
        }),
    });
    renderRoute('/teachers');
    await userEvent.click((await screen.findAllByRole('button', { name: 'Add teacher' }))[0]!);
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Full name/), 'Meera Joshi');
    await userEvent.type(within(dialog).getByLabelText(/^Email/), 'meera@college.edu');
    await userEvent.type(within(dialog).getByLabelText(/Employee no/), 'EMP-9');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Create teacher and send invitation' }),
    );

    expect(
      await screen.findByText('An invitation was emailed to meera@college.edu.'),
    ).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Meera Joshi' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend invitation' })).toBeInTheDocument();
    expect(await screen.findByLabelText(/Publish announcements/)).not.toBeChecked();
    expect(lastBody(fetch, 'POST', '/api/v1/admin/teachers')).toMatchObject({
      full_name: 'Meera Joshi',
      email: 'meera@college.edu',
      employee_no: 'EMP-9',
      phone: null,
    });
  });
});

// --------------------------------------------------------------- import

function report(overrides: Partial<ImportReport> = {}): ImportReport {
  return {
    file_name: 'students.csv',
    total_rows: 3,
    valid_rows: 2,
    error_rows: 1,
    missing_columns: [],
    unknown_columns: ['password'],
    errors: [{ row: 3, column: 'course_code', message: 'No course with code XX-DIP.' }],
    warnings: [],
    preview: [
      {
        row: 2,
        enrollment_no: '2502001',
        full_name: 'Asha Pawar',
        course_code: 'CO-DIP',
        division_code: 'CO3-A',
        roll_no: 5,
        guardian_name: null,
        valid: true,
      },
      {
        row: 3,
        enrollment_no: '2502002',
        full_name: 'Bad Course',
        course_code: 'XX-DIP',
        division_code: null,
        roll_no: null,
        guardian_name: null,
        valid: false,
      },
      {
        row: 4,
        enrollment_no: '2502003',
        full_name: 'Sana Shaikh',
        course_code: 'CO-DIP',
        division_code: null,
        roll_no: null,
        guardian_name: null,
        valid: true,
      },
    ],
    columns: [],
    ...overrides,
  };
}

describe('student import', () => {
  it('previews row errors and imports only after choosing to skip them', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      'POST /api/v1/admin/imports/students/preview': () => ok(report()),
      'POST /api/v1/admin/imports/students/commit': () =>
        ok({
          file_name: 'students.csv',
          mode: 'valid_only',
          total_rows: 3,
          imported: 2,
          skipped: 1,
          enrolled: 1,
          parents_created: 0,
          guardians_linked: 0,
          errors: [{ row: 3, column: 'course_code', message: 'No course with code XX-DIP.' }],
        }),
    });
    renderRoute('/students/import');

    const file = new File(['enrollment_no,full_name,course_code\n'], 'students.csv', {
      type: 'text/csv',
    });
    await userEvent.upload(await screen.findByLabelText('Student file'), file);

    const errors = await screen.findByRole('table', { name: 'Import errors' });
    expect(within(errors).getByText('No course with code XX-DIP.')).toBeInTheDocument();
    expect(screen.getByText(/will not be saved: password/)).toBeInTheDocument();
    const importButton = screen.getByRole('button', { name: 'Import 3 students' });
    expect(importButton).toBeDisabled();
    expect(lastBody(fetch, 'POST', '/api/v1/admin/imports/students/preview')).toBeInstanceOf(
      FormData,
    );

    await userEvent.click(screen.getByLabelText(/Import the correct rows and skip the others/));
    await userEvent.click(screen.getByRole('button', { name: 'Import 2 students' }));
    expect(await screen.findByText('Import finished')).toBeInTheDocument();
    const sent = lastBody(fetch, 'POST', '/api/v1/admin/imports/students/commit') as FormData;
    expect(sent.get('mode')).toBe('valid_only');
    expect(sent.get('confirm_warnings')).toBe('false');
    expect((sent.get('file') as File).name).toBe('students.csv');
  });

  it('needs confirmation for possible duplicates and refuses other file types', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      'POST /api/v1/admin/imports/students/preview': () =>
        ok(
          report({
            valid_rows: 1,
            total_rows: 1,
            error_rows: 0,
            errors: [],
            unknown_columns: [],
            warnings: [
              {
                row: 2,
                message: 'Same name and date of birth as an existing student.',
                matches: [{ id: 'stu-2', enrollment_no: '2501002', full_name: 'Demo Student Two' }],
              },
            ],
            preview: [report().preview[0]!],
          }),
        ),
    });
    renderRoute('/students/import');
    await userEvent.upload(
      await screen.findByLabelText('Student file'),
      new File(['x'], 'notes.txt'),
      { applyAccept: false },
    );
    expect(await screen.findByText('Choose a .csv or .xlsx file.')).toBeInTheDocument();
    expect(calls(fetch).some((c) => c.includes('/imports/'))).toBe(false);

    await userEvent.upload(screen.getByLabelText('Student file'), new File(['x'], 'students.csv'));
    const button = await screen.findByRole('button', { name: 'Import 1 student' });
    expect(button).toBeDisabled();
    await userEvent.click(screen.getByLabelText('These are different people; import them anyway'));
    expect(button).toBeEnabled();
  });
});

// ------------------------------------------------------- roles & scope

describe('role restrictions', () => {
  it('keeps teachers out of administration screens', async () => {
    startSignedIn();
    const fetch = mockApi({ ...healthy, '/api/v1/me': () => ok(users.teacher) });
    renderRoute('/teachers');
    expect(
      await screen.findByRole('heading', { name: "You don't have access to this page" }),
    ).toBeInTheDocument();
    expect(calls(fetch).some((c) => c.includes('/admin/'))).toBe(false);
  });

  it('makes a super administrator choose a college, then sends it with every request', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': () => ok(users.superAdmin),
      '/api/v1/admin/institutions': () =>
        ok([
          {
            id: 'inst-b',
            name: 'Second College',
            code: 'SC',
            status: 'active',
            student_count: 1,
            teacher_count: 1,
          },
        ]),
      '/api/v1/admin/academics/options': () => ok(OPTIONS),
      '/api/v1/admin/teachers': () => page([]),
    });
    renderRoute('/teachers');
    expect(await screen.findByText('Choose a college first')).toBeInTheDocument();
    expect(calls(fetch).some((c) => c.includes('/admin/teachers'))).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'Choose a college' }));
    await userEvent.click(await screen.findByRole('button', { name: /Second College/ }));
    expect(await screen.findByText('No teachers yet')).toBeInTheDocument();
    expect(headerOf(fetch, '/api/v1/admin/teachers', 'X-Institution-ID')).toBe('inst-b');
  });
});

describe('audit log', () => {
  it('filters by date range and shows the server’s date errors', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...asAdmin,
      '/api/v1/admin/audit-logs/facets': () =>
        ok({ actions: ['students.created'], entity_types: ['student'] }),
      '/api/v1/admin/audit-logs': ({ url }) =>
        url.searchParams.get('to') === '2026-11-01'
          ? fail(422, 'validation_error', 'Check the dates.', {
              to: ['Must be on or after the start date.'],
            })
          : page([
              {
                id: 'a-1',
                occurred_at: '2026-12-01T10:00:00+00:00',
                action: 'students.created',
                outcome: 'success',
                entity_type: 'student',
                entity_id: 'stu-1',
                actor_role: 'COLLEGE_ADMIN',
                ip_address: '127.0.0.1',
                user_agent: 'test',
                metadata: { enrollment_no: '2501001' },
                request_id: 'r-1',
                actor_id: 'p-1',
                actor_name: 'Asha Kulkarni',
                actor_email: 'admin@college.edu',
              },
            ]),
    });
    renderRoute('/audit');
    expect(await screen.findByText('students.created', { selector: 'code' })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('From'), '2026-12-01');
    await waitFor(() => expect(calls(fetch).some((c) => c.includes('from=2026-12-01'))).toBe(true));
    await userEvent.type(screen.getByLabelText('To'), '2026-11-01');
    expect(await screen.findByText('Must be on or after the start date.')).toBeInTheDocument();
  });
});
