import type {
  AttendanceOptions,
  AttendanceSessionDetail,
  CurrentUser,
  TeacherDashboard,
} from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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
const asTeacher = { ...healthy, '/api/v1/me': me(users.teacher) };

const POLICY = {
  threshold: 75,
  leave_policy: 'exclude' as const,
  min_sessions: 10,
  edit_window_hours: 48,
  alert_scope: 'overall_and_subject' as const,
  cooldown_days: 7,
  notify_on_recovery: false,
  alerts_enabled: true,
};

const OPTIONS: AttendanceOptions = {
  classes: [
    {
      academic_year_id: 'ay-1',
      academic_year: '2026-27',
      is_current: true,
      semester_id: 'sem-3',
      semester_number: 3,
      course_code: 'CO',
      course_name: 'Diploma in Computer Engineering',
      division_id: 'div-1',
      division_name: 'A',
      division_code: 'CO3A',
      subject_id: 'sub-1',
      subject_code: 'DSU',
      subject_name: 'Data Structures Using C',
      is_class_teacher: true,
    },
  ],
  periods_per_day: 8,
  today: '2026-12-05',
  policy: POLICY,
  can_correct: false,
};

const DIVISION = {
  id: 'div-1',
  name: 'A',
  code: 'CO3A',
  semester_id: 'sem-3',
  semester_number: 3,
  course_id: 'co',
  course_name: 'Diploma in Computer Engineering',
  course_code: 'CO',
  academic_year_id: 'ay-1',
  academic_year: '2026-27',
};
const SUBJECT = { id: 'sub-1', code: 'DSU', name: 'Data Structures Using C' };
const ROLL = [
  { student_id: 'stu-1', full_name: 'Asha Patil', enrollment_no: 'EN001', roll_no: 1 },
  { student_id: 'stu-2', full_name: 'Neha Joshi', enrollment_no: 'EN002', roll_no: 2 },
];

function session(overrides: Partial<AttendanceSessionDetail> = {}): AttendanceSessionDetail {
  return {
    id: 'ses-1',
    division_id: 'div-1',
    subject_id: 'sub-1',
    session_date: '2026-12-02',
    period_no: 1,
    topic: 'Linked lists',
    status: 'submitted',
    cancel_reason: null,
    submitted_at: '2026-12-02T10:00:00+05:30',
    created_by: 'prof-1',
    created_by_name: 'Ravi Deshmukh',
    created_at: '2026-12-02T10:00:00+05:30',
    last_edited_by: null,
    last_edited_by_name: null,
    last_edited_at: null,
    edit_count: 0,
    division: DIVISION,
    subject: SUBJECT,
    records: [
      {
        ...ROLL[0]!,
        status: 'present',
        remarks: null,
        marked_by: 'prof-1',
        marked_by_name: 'Ravi Deshmukh',
        marked_at: null,
        updated_at: null,
      },
      {
        ...ROLL[1]!,
        status: 'absent',
        remarks: null,
        marked_by: 'prof-1',
        marked_by_name: 'Ravi Deshmukh',
        marked_at: null,
        updated_at: null,
      },
    ],
    unrecorded_students: [],
    counts: { present: 1, absent: 1, approved_leave: 0 },
    changes: [],
    rights: {
      can_edit: true,
      reason_required: false,
      deadline: '2026-12-04T10:00:00+05:30',
      message: null,
    },
    ...overrides,
  };
}

function lastBody(spy: ReturnType<typeof mockApi>, method: string, path: string) {
  const call = [...spy.mock.calls].reverse().find(([input, init]) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return (init?.method ?? 'GET').toUpperCase() === method && new URL(href).pathname === path;
  });
  return call ? (JSON.parse(String(call[1]?.body)) as Record<string, unknown>) : undefined;
}

describe('taking attendance', () => {
  it('marks every enrolled student and saves records, never a percentage', async () => {
    startSignedIn();
    const user = userEvent.setup();
    const fetch = mockApi({
      ...asTeacher,
      '/api/v1/attendance/options': () => ok(OPTIONS),
      '/api/v1/attendance/sheet': ({ url }) => {
        expect(url.searchParams.get('division_id')).toBe('div-1');
        expect(url.searchParams.get('subject_id')).toBe('sub-1');
        expect(url.searchParams.get('date')).toBe('2026-12-05');
        expect(url.searchParams.get('period')).toBe('1');
        return ok({
          exists: false,
          division: DIVISION,
          subject: SUBJECT,
          session_date: '2026-12-05',
          period_no: 1,
          students: ROLL,
          rights: { can_edit: true, reason_required: false, deadline: null, message: null },
        });
      },
      'POST /api/v1/attendance/sessions': () =>
        ok(session({ counts: { present: 1, absent: 1, approved_leave: 0 } })),
    });
    renderRoute('/attendance');

    expect(await screen.findByText('Asha Patil')).toBeInTheDocument();
    expect(screen.getByText('Not taken yet')).toBeInTheDocument();
    const neha = screen.getByRole('radiogroup', { name: 'Attendance for Neha Joshi' });
    await user.click(within(neha).getByRole('radio', { name: 'Absent' }));
    const asha = screen.getByRole('radiogroup', { name: 'Attendance for Asha Patil' });
    expect(within(asha).getByRole('radio', { name: 'Present' })).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Save attendance' }));

    expect(await screen.findByText('Attendance saved')).toBeInTheDocument();
    const body = lastBody(fetch, 'POST', '/api/v1/attendance/sessions')!;
    expect(body).toEqual({
      division_id: 'div-1',
      subject_id: 'sub-1',
      session_date: '2026-12-05',
      period_no: 1,
      topic: null,
      reason: null,
      records: [
        { student_id: 'stu-1', status: 'present', remarks: null },
        { student_id: 'stu-2', status: 'absent', remarks: null },
      ],
    });
    expect(JSON.stringify(body)).not.toMatch(/percent/);
  });

  it('asks for a reason after the edit window and sends only the corrected marks', async () => {
    startSignedIn();
    const user = userEvent.setup();
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.collegeAdmin),
      '/api/v1/attendance/options': () => ok({ ...OPTIONS, can_correct: true }),
      '/api/v1/attendance/sheet': () =>
        ok({
          exists: true,
          session: session({
            rights: {
              can_edit: true,
              reason_required: true,
              deadline: '2026-12-04T10:00:00+05:30',
              message: "The teacher's edit window has passed: give a reason for this change.",
            },
          }),
        }),
      'PUT /api/v1/attendance/sessions/ses-1': () => ok(session({ edit_count: 1 })),
    });
    renderRoute('/attendance?division=div-1&subject=sub-1&date=2026-12-02&period=1');

    expect(await screen.findByText('A reason is needed')).toBeInTheDocument();
    const neha = screen.getByRole('radiogroup', { name: 'Attendance for Neha Joshi' });
    await user.click(within(neha).getByRole('radio', { name: 'Approved leave' }));
    const save = screen.getByRole('button', { name: 'Save corrections (1)' });
    expect(save).toBeDisabled();

    await user.type(
      screen.getByLabelText(/Reason for the change/),
      'Medical certificate submitted',
    );
    expect(save).toBeEnabled();
    await user.click(save);

    expect(await screen.findByText('Attendance corrected')).toBeInTheDocument();
    expect(lastBody(fetch, 'PUT', '/api/v1/attendance/sessions/ses-1')).toEqual({
      records: [{ student_id: 'stu-2', status: 'approved_leave', remarks: null }],
      reason: 'Medical certificate submitted',
    });
  });

  it('shows a closed sheet read-only when the teacher may no longer change it', async () => {
    startSignedIn();
    mockApi({
      ...asTeacher,
      '/api/v1/attendance/options': () => ok(OPTIONS),
      '/api/v1/attendance/sheet': () =>
        ok({
          exists: true,
          session: session({
            rights: {
              can_edit: false,
              reason_required: false,
              deadline: '2026-12-04T10:00:00+05:30',
              message: 'The 48-hour edit window has passed. Ask the college office to correct it.',
            },
          }),
        }),
    });
    renderRoute('/attendance?division=div-1&subject=sub-1&date=2026-12-02&period=1');

    expect(await screen.findByText('Attendance cannot be changed')).toBeInTheDocument();
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();
  });

  it('records a lecture that did not take place, with its reason', async () => {
    startSignedIn();
    const user = userEvent.setup();
    const fetch = mockApi({
      ...asTeacher,
      '/api/v1/attendance/options': () => ok(OPTIONS),
      '/api/v1/attendance/sheet': () =>
        ok({
          exists: false,
          division: DIVISION,
          subject: SUBJECT,
          session_date: '2026-12-05',
          period_no: 1,
          students: ROLL,
          rights: { can_edit: true, reason_required: false, deadline: null, message: null },
        }),
      'POST /api/v1/attendance/sessions': () =>
        ok(session({ status: 'cancelled', cancel_reason: 'College closed for elections' })),
    });
    renderRoute('/attendance');

    await user.click(await screen.findByRole('button', { name: 'Lecture did not take place' }));
    await user.type(
      screen.getByLabelText(/Why did the lecture not take place/),
      'College closed for elections',
    );
    await user.click(screen.getByRole('button', { name: 'Record as cancelled' }));

    expect(await screen.findByText('Lecture recorded as cancelled')).toBeInTheDocument();
    expect(lastBody(fetch, 'POST', '/api/v1/attendance/sessions')).toMatchObject({
      cancelled: true,
      cancel_reason: 'College closed for elections',
    });
    expect(lastBody(fetch, 'POST', '/api/v1/attendance/sessions')).not.toHaveProperty('records');
  });
});

describe('attendance history and reports', () => {
  it('shows who marked a lecture and every correction', async () => {
    startSignedIn();
    mockApi({
      ...asTeacher,
      '/api/v1/attendance/sessions/ses-1': () =>
        ok(
          session({
            edit_count: 1,
            last_edited_by_name: 'Asha Kulkarni',
            last_edited_at: '2026-12-03T09:00:00+05:30',
            changes: [
              {
                id: 'ch-2',
                student_id: 'stu-2',
                full_name: 'Neha Joshi',
                change_type: 'corrected',
                old_status: 'present',
                new_status: 'absent',
                old_remarks: null,
                new_remarks: null,
                reason: 'Register checked again',
                changed_by: 'admin-1',
                changed_by_name: 'Asha Kulkarni',
                changed_at: '2026-12-03T09:00:00+05:30',
              },
            ],
            alert_events: [],
          }),
        ),
    });
    renderRoute('/attendance/records/ses-1');

    expect(
      await screen.findByRole('heading', { name: 'DSU Data Structures Using C' }),
    ).toBeInTheDocument();
    const history = screen.getByRole('table', { name: 'Change history' });
    expect(within(history).getByText('Register checked again')).toBeInTheDocument();
    expect(within(history).getByText('Absent')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Correct attendance' })).toHaveAttribute(
      'href',
      '/attendance?division=div-1&subject=sub-1&date=2026-12-02&period=1',
    );
  });

  it('renders a server-computed report and exports it as CSV', async () => {
    startSignedIn();
    const user = userEvent.setup();
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const fetch = mockApi({
      ...asTeacher,
      '/api/v1/attendance/options': () => ok(OPTIONS),
      '/api/v1/attendance/reports/subject': ({ url }) =>
        url.searchParams.get('format') === 'csv'
          ? new Response('Roll,Student\n', {
              headers: {
                'Content-Type': 'text/csv',
                'Content-Disposition': 'attachment; filename="attendance-dsu-co3a.csv"',
              },
            })
          : ok({
              kind: 'subject',
              table: {
                title: 'Subject attendance - DSU Data Structures Using C - CO3A',
                subtitle: ['Lectures held: 12, cancelled: 1.'],
                columns: ['Roll', 'Student', '%', 'Status'],
                rows: [
                  [1, 'Asha Patil', '91.67', ''],
                  [2, 'Neha Joshi', '58.33', 'Short'],
                ],
              },
            }),
    });
    renderRoute('/attendance/reports?tab=subject');

    expect(await screen.findByText('Neha Joshi')).toBeInTheDocument();
    expect(screen.getByText('Short')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));

    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(requestsMade(fetch)).toContain(
      'GET /api/v1/attendance/reports/subject?division_id=div-1&subject_id=sub-1&format=csv',
    );
  });

  it('lists students below the minimum', async () => {
    startSignedIn();
    mockApi({
      ...asTeacher,
      '/api/v1/attendance/options': () => ok(OPTIONS),
      '/api/v1/attendance/shortages': () =>
        ok({
          policy: POLICY,
          total: 1,
          student_count: 1,
          students: [
            {
              student_id: 'stu-2',
              division_id: 'div-1',
              subject_id: null,
              full_name: 'Neha Joshi',
              enrollment_no: 'EN002',
              division_code: 'CO3A',
              subject_code: null,
              subject_name: null,
              present: 7,
              absent: 5,
              approved_leave: 0,
              attended: 7,
              counted: 12,
              percentage: 58.33,
              is_short: true,
            },
          ],
        }),
    });
    renderRoute('/attendance/shortages');

    expect(await screen.findByRole('link', { name: 'Neha Joshi' })).toHaveAttribute(
      'href',
      '/students/stu-2',
    );
    expect(screen.getByText('Overall')).toBeInTheDocument();
    expect(screen.getByText('58.33%')).toBeInTheDocument();
  });
});

describe('teacher dashboard', () => {
  const DASHBOARD: TeacherDashboard = {
    today: '2026-12-05',
    assignments: [
      {
        id: 'ta-1',
        assignment_type: 'subject',
        division_id: 'div-1',
        division_name: 'A',
        division_code: 'CO3A',
        semester_id: 'sem-3',
        semester_number: 3,
        course_code: 'CO',
        course_name: 'Diploma in Computer Engineering',
        academic_year: '2026-27',
        subject_id: 'sub-1',
        subject_code: 'DSU',
        subject_name: 'Data Structures Using C',
        student_count: 2,
      },
    ],
    counts: {
      subjects: 1,
      divisions: 1,
      students: 2,
      classes_today: 1,
      classes_marked: 0,
      short_students: 1,
      shortages: 1,
    },
    todays_classes: [
      {
        id: 'ta-1',
        assignment_type: 'subject',
        division_id: 'div-1',
        division_name: 'A',
        division_code: 'CO3A',
        semester_id: 'sem-3',
        semester_number: 3,
        course_code: 'CO',
        course_name: 'Diploma in Computer Engineering',
        academic_year: '2026-27',
        subject_id: 'sub-1',
        subject_code: 'DSU',
        subject_name: 'Data Structures Using C',
        student_count: 2,
        status: 'not_marked',
        sessions: [],
      },
    ],
    shortages: [
      {
        student_id: 'stu-2',
        division_id: 'div-1',
        subject_id: 'sub-1',
        full_name: 'Neha Joshi',
        enrollment_no: 'EN002',
        division_code: 'CO3A',
        subject_code: 'DSU',
        subject_name: 'Data Structures Using C',
        present: 7,
        absent: 5,
        approved_leave: 0,
        attended: 7,
        counted: 12,
        percentage: 58.33,
        is_short: true,
      },
    ],
    policy: POLICY,
    recent_updates: [],
    announcements: [
      {
        id: 'an-1',
        title: 'Staff meeting on Monday',
        body: 'All teaching staff meet in the seminar hall.',
        category: 'general',
        priority: 'important',
        published_at: '2026-12-04T09:00:00+05:30',
      },
    ],
  };

  it('shows only the teacher’s own classes, today’s status and shortages', async () => {
    startSignedIn();
    const fetch = mockApi({ ...asTeacher, '/api/v1/teacher/dashboard': () => ok(DASHBOARD) });
    renderRoute('/');

    expect(await screen.findByRole('heading', { name: 'Welcome, Ravi' })).toBeInTheDocument();
    expect(await screen.findByText('0 of 1')).toBeInTheDocument();
    expect(screen.getByText('1 class not recorded yet')).toBeInTheDocument();
    const takeLinks = screen.getAllByRole('link', { name: 'Take attendance' });
    expect(takeLinks.map((l) => l.getAttribute('href'))).toContain(
      '/attendance?division=div-1&subject=sub-1&date=2026-12-05',
    );
    expect(screen.getByRole('link', { name: 'Neha Joshi' })).toHaveAttribute(
      'href',
      '/students/stu-2',
    );
    expect(screen.getByText('Staff meeting on Monday')).toBeInTheDocument();
    expect(requestsMade(fetch).some((r) => r.includes('/admin/'))).toBe(false);
  });

  it('lists pending work, and keeps the rest when one request fails', async () => {
    startSignedIn();
    const user = userEvent.setup();
    let queriesUp = false;
    const fetch = mockApi({
      ...asTeacher,
      '/api/v1/teacher/dashboard': () => ok(DASHBOARD),
      '/api/v1/exams/mark-sheets': () =>
        ok([
          {
            examination_id: 'ex-1',
            examination_name: 'Term End December',
            examination_status: 'scheduled',
            exam_type_name: 'Term-end examination',
            course_code: 'CO',
            semester_number: 3,
            examination_subject_id: 'paper-1',
            subject_code: 'DSU',
            subject_name: 'Data Structures Using C',
            exam_date: '2026-12-11',
            division_id: 'div-1',
            division_code: 'CO3A',
            division_name: 'A',
            status: 'draft',
            submitted_at: null,
            reopen_count: 0,
            reopen_reason: null,
            students: 2,
            entered: 1,
          },
        ]),
      '/api/v1/staff/queries': () =>
        queriesUp
          ? ok([], { page: 1, page_size: 1, total: 3 })
          : fail(500, 'internal_error', 'Something went wrong. Try again.'),
    });
    renderRoute('/');

    expect(
      await screen.findByRole('link', { name: 'Enter marks: DSU, Division A' }),
    ).toHaveAttribute('href', '/marks/paper-1/div-1');
    expect(screen.getByText('Term End December · 1 of 2 entered')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "Record today's attendance" })).toHaveAttribute(
      'href',
      '/attendance',
    );
    expect(await screen.findByText('Queries could not be checked.')).toBeInTheDocument();
    expect(requestsMade(fetch).some((r) => r.includes('/exams/mark-sheets?status=draft'))).toBe(
      true,
    );

    queriesUp = true;
    const failed = screen.getByText('Queries could not be checked.').parentElement!;
    await user.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Answer 3 queries' })).toHaveAttribute(
      'href',
      '/queries',
    );
  });
});
