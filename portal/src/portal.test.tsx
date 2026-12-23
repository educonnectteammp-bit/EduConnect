import type {
  CurrentUser,
  InboxNotification,
  PortalProfile,
  PortalQuery,
  StudentAttendanceReport,
} from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { emptyInbox, neha, rohan } from './test/fixtures';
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

const report = (overrides: Partial<StudentAttendanceReport> = {}): StudentAttendanceReport => ({
  kind: 'student',
  student: { id: 'stu-1', full_name: 'Neha Patil', enrollment_no: '2501001', status: 'active' },
  semesters: [
    {
      id: 'sem-3',
      number: 3,
      course_code: 'CO',
      academic_year: '2026-27',
      enrollment_status: 'active',
      division_code: 'A',
    },
  ],
  semester_id: 'sem-3',
  policy: {
    threshold: 75,
    leave_policy: 'exclude',
    min_sessions: 10,
  } as StudentAttendanceReport['policy'],
  today: '2026-12-11',
  overall: {
    present: 9,
    absent: 3,
    approved_leave: 0,
    attended: 9,
    counted: 12,
    percentage: 75,
    is_short: false,
  },
  subjects: [
    {
      id: 'sub-1',
      code: 'DSU',
      name: 'Data Structures Using C',
      present: 3,
      absent: 3,
      approved_leave: 0,
      attended: 3,
      counted: 6,
      percentage: 50,
      is_short: true,
    },
    {
      id: 'sub-2',
      code: 'DBM',
      name: 'Database Management',
      present: 6,
      absent: 0,
      approved_leave: 0,
      attended: 6,
      counted: 6,
      percentage: 100,
      is_short: false,
    },
  ],
  history: [
    {
      session_id: 'ses-1',
      session_date: '2026-12-10',
      period_no: 2,
      session_status: 'completed' as never,
      subject_code: 'DSU',
      subject_name: 'Data Structures Using C',
      status: 'absent',
      remarks: 'Teacher-only remark',
      marked_by_name: 'Anita Deshmukh',
      updated_at: null,
      corrections: 0,
    },
  ],
  alert_events: [],
  table: { columns: [], rows: [] } as never,
  ...overrides,
});

describe('attendance', () => {
  it('shows the shortage, subject-wise meters and history without teacher remarks', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/students': () => ok([neha, rohan]),
      '/api/v1/attendance/reports/students/stu-1': () => ok(report()),
    });
    renderRoute('/attendance/stu-1');

    expect(
      await screen.findByRole('heading', { name: 'Attendance · Neha Patil' }),
    ).toBeInTheDocument();
    const alert = screen
      .getByText("Neha Patil's attendance is below the required college limit.")
      .closest('[role="alert"], div')!;
    expect(alert).toHaveTextContent('DSU (50%)');
    expect(
      screen.getByRole('meter', { name: 'Data Structures Using C attendance' }),
    ).toHaveAttribute('aria-valuenow', '50');
    const history = screen.getByRole('table', { name: 'Attendance history' });
    expect(within(history).getByText('Absent')).toBeInTheDocument();
    expect(screen.queryByText('Teacher-only remark')).toBeNull();
    expect(screen.queryByText('Anita Deshmukh')).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Showing information for' })).toBeInTheDocument();
  });

  it('is "My Attendance" for the student, with day counts, the warning and the explanation', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/students': () => ok([neha]),
      '/api/v1/attendance/reports/students/stu-1': () =>
        ok(
          report({
            overall: { ...report().overall!, percentage: 70, is_short: true },
            days: { working: 8, present: 6, absent: 2, leave: 0 },
          }),
        ),
    });
    renderRoute('/attendance/stu-1');
    expect(await screen.findByRole('heading', { name: 'My Attendance' })).toBeInTheDocument();
    expect(
      screen.getByText('Your attendance is below the required college limit.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Current attendance: 70%. Required attendance: 75%.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/contact your class teacher or the college office/),
    ).toBeInTheDocument();
    expect(screen.getByText('Working days').nextSibling).toHaveTextContent('8');
    expect(screen.getByText('Absent days').nextSibling).toHaveTextContent('2');
    expect(screen.getByText(/3\/6 · 3 missed/)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'How the percentage is calculated' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Approved leave is left out/)).toBeInTheDocument();
  });

  it('asks the API again for a month, and refuses a backwards date range', async () => {
    startSignedIn();
    const spy = mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/students': () => ok([neha]),
      '/api/v1/attendance/reports/students/stu-1': () => ok(report()),
    });
    renderRoute('/attendance/stu-1');
    await screen.findByRole('heading', { name: 'My Attendance' });
    const month = screen.getByLabelText('Month');
    await userEvent.type(month, '2026-11');
    await waitFor(() =>
      expect(requestsMade(spy)).toContain(
        'GET /api/v1/attendance/reports/students/stu-1?from=2026-11-01&to=2026-11-30',
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Show the whole semester' }));
    const from = screen.getByLabelText('From');
    await userEvent.type(from, '2026-12-10');
    await userEvent.type(screen.getByLabelText('To'), '2026-12-01');
    expect(
      await screen.findByText('The start date must be before the end date.'),
    ).toBeInTheDocument();
    expect(requestsMade(spy)).not.toContain(
      'GET /api/v1/attendance/reports/students/stu-1?from=2026-12-10&to=2026-12-01',
    );
  });

  it('answers not found for a student who is not linked', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/students': () => ok([neha]),
      '/api/v1/attendance/reports/students/stu-9': () =>
        fail(404, 'not_found', 'Student not found.'),
    });
    renderRoute('/attendance/stu-9');
    expect(await screen.findByText('Student not found')).toBeInTheDocument();
  });
});

const message = (overrides: Partial<InboxNotification>): InboxNotification => ({
  id: 'n-1',
  title: 'Fee due soon',
  body: 'Tuition fee is due on 20 December.',
  category: 'fees',
  priority: 'important',
  created_at: '2026-12-10T09:00:00Z',
  read_at: null,
  student_id: 'stu-1',
  student_name: 'Neha Patil',
  link: null,
  ...overrides,
});

describe('inbox', () => {
  it('marks one message and then all messages as read', async () => {
    startSignedIn();
    let read = false;
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': () =>
        ok(
          [
            message({ read_at: read ? '2026-12-11T10:00:00Z' : null }),
            message({ id: 'n-2', title: 'Results published', category: 'results' }),
          ],
          { page: 1, page_size: 20, total: 2, unread: read ? 1 : 2 },
        ),
      'POST /api/v1/me/notifications/n-1/read': () => {
        read = true;
        return ok({ read: true });
      },
      'POST /api/v1/me/notifications/read-all': () => ok({ updated: 1 }),
    });
    renderRoute('/inbox');

    expect(await screen.findByText('Fee due soon')).toBeInTheDocument();
    expect(screen.getAllByText('About Neha Patil').length).toBeGreaterThan(0);
    const buttons = screen.getAllByRole('button', { name: 'Mark as read' });
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[0]!);
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Mark as read' })).toHaveLength(1),
    );
    expect(requestsMade(fetch)).toContain('POST /api/v1/me/notifications/n-1/read');

    await userEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(await screen.findByText('Marked 1 as read')).toBeInTheDocument();
  });

  it('shows a useful empty state', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 20, total: 0, unread: 0 }),
    });
    renderRoute('/inbox');
    expect(await screen.findByText('No messages yet')).toBeInTheDocument();
  });
});

const query = (overrides: Partial<PortalQuery> = {}): PortalQuery => ({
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
  submitted_by_name: 'Sunil Patil',
  submitted_by_role: 'PARENT',
  student_id: 'stu-1',
  student_name: 'Neha Patil',
  enrollment_no: '2501001',
  relationship: 'father',
  ...overrides,
});
const categories = [
  { value: 'attendance', label: 'Attendance' },
  { value: 'general', label: 'General' },
];

describe('questions', () => {
  it('lets a parent ask about one of their children and shows validation errors', async () => {
    startSignedIn();
    let sent: unknown;
    let attempts = 0;
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/students': () => ok([neha, rohan]),
      'GET /api/v1/portal/queries': () => ok({ queries: [], categories }),
      'POST /api/v1/portal/queries': ({ body }) => {
        attempts += 1;
        if (attempts === 1)
          return fail(422, 'validation_error', 'Check the form.', {
            subject: ['Enter a subject.'],
          });
        sent = body;
        return ok(query({ student_id: 'stu-3', student_name: 'Rohan Patil' }), undefined);
      },
      'GET /api/v1/portal/queries/q-1': () =>
        ok(query({ student_id: 'stu-3', student_name: 'Rohan Patil' })),
    });
    renderRoute('/queries/new');

    await screen.findByRole('option', { name: 'Attendance' });
    await userEvent.selectOptions(screen.getByLabelText(/Topic/), 'attendance');
    await userEvent.selectOptions(screen.getByLabelText('About'), 'stu-3');
    await userEvent.type(screen.getByLabelText(/Your question/), 'Rohan was unwell.');
    await userEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(await screen.findByText('Enter a subject.')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Subject/), 'Missed lectures');
    await userEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(await screen.findByRole('heading', { name: 'Missed lectures' })).toBeInTheDocument();
    expect(sent).toEqual({
      category: 'attendance',
      subject: 'Missed lectures',
      message: 'Rohan was unwell.',
      student_id: 'stu-3',
    });
  });

  it('shows the reply and lets the sender close the question', async () => {
    startSignedIn();
    let closed = false;
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      'GET /api/v1/portal/queries': () => ok({ queries: [], categories }),
      'GET /api/v1/portal/queries/q-1': () =>
        ok(
          query({
            status: closed ? 'closed' : 'resolved',
            response: 'Leave noted; please send the certificate.',
            responded_at: '2026-12-11T08:00:00Z',
            responded_by_name: 'Anita Deshmukh',
          }),
        ),
      'POST /api/v1/portal/queries/q-1/close': () => {
        closed = true;
        return ok(
          query({ status: 'closed', response: 'Leave noted; please send the certificate.' }),
        );
      },
    });
    renderRoute('/queries/q-1');

    expect(
      await screen.findByText('Leave noted; please send the certificate.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Answered')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'My question is answered' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Close question' }));
    expect(await screen.findByText('Closed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'My question is answered' })).toBeNull();
  });

  it('shows every reply in order and the status changes', async () => {
    startSignedIn();
    const at = (minute: number) => `2026-12-11T08:${String(minute).padStart(2, '0')}:00Z`;
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      'GET /api/v1/portal/queries': () => ok({ queries: [], categories }),
      'GET /api/v1/portal/queries/q-1': () =>
        ok(
          query({
            status: 'open',
            response: 'Received, thanks.',
            responded_at: at(30),
            responded_by_name: 'Ravi Deshmukh',
            history: [
              {
                id: 'e1',
                kind: 'submitted',
                body: 'Neha was unwell.',
                from_status: null,
                to_status: 'open',
                created_at: at(0),
                actor_name: 'Sunil Patil',
              },
              {
                id: 'e2',
                kind: 'reply',
                body: 'Please send a certificate.',
                from_status: 'open',
                to_status: null,
                created_at: at(10),
                actor_name: 'Ravi Deshmukh',
              },
              {
                id: 'e3',
                kind: 'reply',
                body: 'Received, thanks.',
                from_status: 'open',
                to_status: 'resolved',
                created_at: at(30),
                actor_name: 'Ravi Deshmukh',
              },
              {
                id: 'e4',
                kind: 'reopened',
                body: null,
                from_status: 'closed',
                to_status: 'open',
                created_at: at(40),
                actor_name: null,
              },
            ],
          }),
        ),
    });
    renderRoute('/queries/q-1');

    const replies = await screen.findByRole('list', { name: 'Replies' });
    const items = within(replies).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Please send a certificate.');
    expect(items[1]).toHaveTextContent('Received, thanks.');
    expect(screen.getByRole('heading', { name: 'Conversation' })).toBeInTheDocument();
    expect(screen.getByText(/^Reopened/)).toBeInTheDocument();
  });

  it('answers not found for a question from another account', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      'GET /api/v1/portal/queries/q-9': () => fail(404, 'not_found', 'Query not found.'),
    });
    renderRoute('/queries/q-9');
    expect(await screen.findByText('Question not found')).toBeInTheDocument();
  });
});

const parentProfile = (overrides: Partial<PortalProfile> = {}): PortalProfile =>
  ({
    kind: 'parent',
    details: {
      id: 'par-1',
      full_name: 'Sunil Patil',
      email: 'parent1@example.test',
      phone: '+919800000001',
      whatsapp_phone: null,
      preferred_language: 'en',
    },
    editable: ['phone', 'whatsapp_phone'],
    email_request: null,
    last_decision: null,
    ...overrides,
  }) as PortalProfile;

describe('my details', () => {
  it('lets a parent change phone numbers and warns that WhatsApp needs a fresh opt-in', async () => {
    startSignedIn();
    let saved: unknown;
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      'GET /api/v1/portal/profile': () => ok(parentProfile()),
      'PATCH /api/v1/portal/profile': ({ body }) => {
        saved = body;
        return ok(
          parentProfile({
            details: { ...parentProfile().details, whatsapp_phone: '+919811111111' },
            whatsapp_needs_consent: true,
          } as Partial<PortalProfile>),
        );
      },
    });
    renderRoute('/profile');

    const whatsapp = await screen.findByLabelText(/WhatsApp number/);
    await userEvent.type(whatsapp, '+919811111111');
    await userEvent.click(screen.getByRole('button', { name: 'Save contact details' }));
    expect(await screen.findByText('Turn on WhatsApp for the new number')).toBeInTheDocument();
    const page = within(screen.getByRole('main'));
    expect(page.getByRole('link', { name: 'Message settings' })).toHaveAttribute(
      'href',
      '/messages',
    );
    expect(saved).toEqual({ phone: '+919800000001', whatsapp_phone: '+919811111111' });
  });

  it('sends an email change to the office and lets the parent withdraw it', async () => {
    startSignedIn();
    let pending = false;
    const request = {
      id: 'ccr-1',
      field: 'email' as const,
      new_value: 'new@example.test',
      note: null,
      status: 'pending' as const,
      created_at: '2026-12-11T09:00:00Z',
    };
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      'GET /api/v1/portal/profile': () =>
        ok(parentProfile({ email_request: pending ? request : null })),
      'POST /api/v1/portal/profile/email-request': () => {
        pending = true;
        return ok(parentProfile({ email_request: request }));
      },
      'DELETE /api/v1/portal/profile/email-request': () => {
        pending = false;
        return ok(parentProfile());
      },
    });
    renderRoute('/profile');

    await userEvent.type(await screen.findByLabelText(/New email/), 'new@example.test');
    await userEvent.click(
      screen.getByRole('button', { name: 'Ask the office to change my email' }),
    );
    expect(await screen.findByText('Waiting for the office')).toBeInTheDocument();
    expect(screen.getByText('new@example.test')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw request' }));
    expect(await screen.findByLabelText(/New email/)).toBeInTheDocument();
  });

  it('lets a student edit phone and address but not their sign-in email', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/me/notifications': emptyInbox,
      'GET /api/v1/portal/profile': () =>
        ok({
          kind: 'student',
          details: {
            id: 'student-1',
            full_name: 'Neha Patil',
            enrollment_no: '2501001',
            email: 'student1@example.test',
            phone: null,
            address: null,
            date_of_birth: '2008-05-01',
            gender: 'female',
            admission_year: 2025,
            status: 'active',
            course_name: 'Diploma in Computer Engineering',
            course_code: 'CO',
            division_name: 'A',
            semester_number: 3,
            roll_no: 1,
            academic_year: '2026-27',
          },
          editable: ['phone', 'address'],
          email_request: null,
          last_decision: null,
        }),
    });
    renderRoute('/profile');

    expect(await screen.findByLabelText('Address')).toBeInTheDocument();
    expect(screen.getByLabelText(/Mobile number/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/WhatsApp number/)).toBeNull();
    expect(screen.queryByLabelText(/New email/)).toBeNull();
    expect(screen.getByText(/ask for a correction below/)).toBeInTheDocument();
  });
});

describe('Ask the Office and corrections (Phase 8)', () => {
  it('sends a follow-up and adds a file on an answered question', async () => {
    startSignedIn();
    let wrote: string | null = null;
    const followed = () =>
      query({
        status: 'open',
        can_follow_up: true,
        can_attach: true,
        history: [
          {
            id: 'e9',
            kind: 'follow_up',
            body: wrote,
            from_status: 'resolved',
            to_status: 'open',
            created_at: '2026-12-11T09:00:00Z',
            actor_name: 'Sunil Patil',
          },
        ],
      });
    const spy = mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      'GET /api/v1/portal/queries': () => ok({ queries: [], categories }),
      'GET /api/v1/portal/queries/q-1': () =>
        wrote !== null
          ? ok(followed())
          : ok(
              query({
                status: 'resolved',
                status_label: 'Answered',
                response: 'Bring the originals.',
                responded_at: '2026-12-11T08:00:00Z',
                can_follow_up: true,
                can_attach: true,
                attachments: [
                  {
                    id: 'att-1',
                    original_name: 'leave.pdf',
                    mime_type: 'application/pdf',
                    size_bytes: 2048,
                    created_at: '2026-12-11T07:00:00Z',
                  },
                ],
              }),
            ),
      'POST /api/v1/portal/queries/q-1/messages': ({ body }) => {
        wrote = (body as { message: string }).message;
        return ok(followed());
      },
      'POST /api/v1/portal/queries/q-1/attachments': () => ok(query({ can_attach: true })),
    });
    renderRoute('/queries/q-1');

    expect(await screen.findByText('leave.pdf')).toBeInTheDocument();
    expect(screen.getByText(/sends the question back to the office/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Your message'), 'Which originals?');
    await userEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() =>
      expect(screen.getByRole('list', { name: 'Replies' })).toHaveTextContent('Which originals?'),
    );
    expect(screen.getByRole('list', { name: 'Replies' })).toHaveTextContent('You wrote');

    const file = new File(['%PDF-1.4 x'], 'marks.pdf', { type: 'application/pdf' });
    await userEvent.upload(screen.getByLabelText('Add a file'), file);
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() =>
      expect(requestsMade(spy)).toContain('POST /api/v1/portal/queries/q-1/attachments'),
    );
  });

  it('refuses a file of the wrong type before sending', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/portal/students': () => ok([neha]),
      'GET /api/v1/portal/queries': () => ok({ queries: [], categories }),
    });
    renderRoute('/queries/new');
    const bad = new File(['MZ'], 'tool.exe', { type: 'application/x-msdownload' });
    await userEvent.upload(await screen.findByLabelText('Attach a file (optional)'), bad, {
      applyAccept: false,
    });
    expect(await screen.findByText('Choose a PDF, JPG or PNG file.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send question' })).toBeDisabled();
  });

  it('lets a student ask the office to correct their name', async () => {
    startSignedIn();
    let sent: unknown;
    const base = {
      kind: 'student' as const,
      details: {
        id: 'student-1',
        full_name: 'Neha Patil',
        enrollment_no: '2501001',
        email: 'student1@example.test',
        phone: null,
        address: null,
        date_of_birth: '2008-05-01',
        gender: 'female',
        admission_year: 2025,
        status: 'active',
        course_name: 'Diploma in Computer Engineering',
        course_code: 'CO',
        division_name: 'A',
        semester_number: 3,
        roll_no: 1,
        academic_year: '2026-27',
      },
      editable: ['phone', 'address'] as ('phone' | 'address')[],
      email_request: null,
      last_decision: null,
      correctable: [
        { value: 'full_name' as const, label: 'Full name' },
        { value: 'date_of_birth' as const, label: 'Date of birth' },
        { value: 'email' as const, label: 'Email' },
      ],
      corrections: [],
    };
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/me/notifications': emptyInbox,
      'GET /api/v1/portal/profile': () => ok(base),
      'POST /api/v1/portal/profile/corrections': ({ body }) => {
        sent = body;
        return ok({
          ...base,
          corrections: [
            {
              id: 'c-1',
              field: 'full_name',
              field_label: 'Full name',
              old_value: 'Neha Patil',
              new_value: 'Neha S. Patil',
              note: null,
              status: 'pending',
              created_at: '2026-12-15T05:00:00Z',
              decided_at: null,
              decision_note: null,
            },
          ],
        });
      },
    });
    renderRoute('/profile');

    await userEvent.selectOptions(await screen.findByLabelText('What is wrong'), 'full_name');
    await userEvent.type(screen.getByLabelText('What it should be'), 'Neha S. Patil');
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    const list = await screen.findByRole('list', { name: 'Your requests' });
    expect(within(list).getByText('Full name: Neha S. Patil')).toBeInTheDocument();
    expect(within(list).getByText('Waiting for the office')).toBeInTheDocument();
    expect(sent).toEqual({ field: 'full_name', value: 'Neha S. Patil' });
  });
});
