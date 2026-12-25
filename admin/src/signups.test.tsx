import type { LinkRequest, SignupRequest } from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { session } from './lib/api';
import { fail, healthy, mockApi, ok, renderRoute, startSignedIn, users } from './test/render';

const approver = {
  ...users.collegeAdmin,
  permissions: [...users.collegeAdmin.permissions, 'signups.approve' as const],
};
const page = (items: unknown[]) => ok(items, { page: 1, page_size: 25, total: items.length });

const studentRequest: SignupRequest = {
  id: 'req-1',
  role: 'STUDENT',
  email: 'neha@example.org',
  full_name: 'Neha Patil',
  phone: null,
  details: { enrollment_no: '2501002', date_of_birth: '2006-05-14' },
  status: 'pending',
  auto_approved: false,
  email_verified: true,
  email_verified_at: '2026-12-13T10:00:00+00:00',
  created_at: '2026-12-13T09:00:00+00:00',
  reviewed_at: null,
  review_note: null,
  reviewed_by_name: null,
  profile_id: 'p-1',
  student_id: null,
  parent_id: null,
  teacher_id: null,
  pending_links: 0,
  student_matches: [
    {
      id: 'stu-2',
      full_name: 'Neha Patil',
      enrollment_no: '2501002',
      date_of_birth: '2006-05-14',
      date_of_birth_matches: true,
      name_matches: true,
      status: 'active',
      has_login: false,
      course_name: 'Diploma in Computer Engineering',
    },
  ],
};

const unverifiedParent: SignupRequest = {
  ...studentRequest,
  id: 'req-2',
  role: 'PARENT',
  email: 'sunil@example.org',
  full_name: 'Sunil Patil',
  phone: '+919811122233',
  details: { preferred_language: 'en' },
  email_verified: false,
  email_verified_at: null,
  student_matches: undefined,
  parent_matches: [],
};

const link: LinkRequest = {
  id: 'lr-1',
  relationship: 'father',
  method: 'code',
  status: 'pending',
  created_at: '2026-12-13T10:00:00+00:00',
  reviewed_at: null,
  review_note: null,
  reviewed_by_name: null,
  parent_profile_id: 'p-9',
  parent_name: 'Sunil Patil',
  parent_email: 'sunil@example.org',
  parent_phone: '+919811122233',
  parent_account_status: 'active',
  parent_id: 'par-9',
  student_id: 'stu-1',
  student_name: 'Rohan Patil',
  enrollment_no: '2501001',
  course_name: 'Diploma in Computer Engineering',
  guardian_count: 1,
  max_guardians: 4,
};

const SETTINGS = {
  signup_enabled: false,
  verification_auto_reminders: false,
  verification_first_after_hours: 24,
  verification_second_after_hours: 72,
  verification_final_after_hours: 168,
  verification_cooldown_hours: 24,
  verification_max_reminders: 3,
  link_code_hours: 48,
};

function base(extra: Record<string, Parameters<typeof mockApi>[0][string]> = {}) {
  return {
    ...healthy,
    '/api/v1/me': () => ok(approver),
    '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 25, total: 0, unread: 0 }),
    '/api/v1/admin/signup-requests/summary': () => ok({ accounts: 2, accounts_ready: 1, links: 1 }),
    '/api/v1/admin/signup-settings': () => ok(SETTINGS),
    ...extra,
  };
}

describe('sign-up requests (ADR-055)', () => {
  it('teachers can apply from the staff sign-in page', async () => {
    mockApi({});
    renderRoute('/login?role=teacher');
    expect(await screen.findByRole('heading', { name: 'Teacher Login' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create Account' })).toHaveAttribute(
      'href',
      '/signup?role=teacher',
    );
    // The role cards live in the portal.
    expect(screen.getByRole('link', { name: '← Back to role selection' })).toHaveAttribute(
      'href',
      'http://localhost:5174/login',
    );
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
      'href',
      '/forgot-password?role=teacher',
    );
  });

  it('the teacher login never opens an administrator login that is still saved', async () => {
    startSignedIn();
    mockApi(base({ 'POST /api/v1/auth/logout': () => ok({ signed_out: true }) }));
    renderRoute('/login?role=teacher');
    expect(
      await screen.findByRole('heading', { name: "You're already logged in" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/\(College administrator\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Keep using this account' })).toHaveAttribute(
      'href',
      '/',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Log out and switch' }));
    expect(await screen.findByRole('heading', { name: 'Teacher Login' })).toBeInTheDocument();
    expect(session.get()).toBeNull();
  });

  it('the teacher login opens the dashboard of a teacher who is still logged in', async () => {
    startSignedIn();
    mockApi(base({ '/api/v1/me': () => ok(users.teacher) }));
    renderRoute('/login?role=teacher');
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Teacher Login' })).not.toBeInTheDocument(),
    );
    expect(await screen.findByRole('navigation', { name: /main/i })).toBeInTheDocument();
    expect(screen.queryByText("You're already logged in")).not.toBeInTheDocument();
  });

  it('lists applications, shows the matching record and approves a student', async () => {
    startSignedIn();
    let approved: unknown;
    mockApi(
      base({
        '/api/v1/admin/signup-requests': () => page([studentRequest, unverifiedParent]),
        'POST /api/v1/admin/signup-requests/req-1/approve': ({ body }) => {
          approved = body;
          return ok({ id: 'req-1', status: 'approved', student_id: 'stu-2' });
        },
      }),
    );
    renderRoute('/signups');
    expect(await screen.findByRole('heading', { name: 'Sign-up requests' })).toBeInTheDocument();
    const neha = (await screen.findByRole('heading', { name: 'Neha Patil' })).closest('li')!;
    expect(within(neha).getByText('Email verified')).toBeInTheDocument();
    expect(within(neha).getByText(/date of birth matches/)).toBeInTheDocument();

    // Email verification is separate from approval: an unverified email can be approved.
    const sunil = screen.getByRole('heading', { name: 'Sunil Patil' }).closest('li')!;
    expect(within(sunil).getByText('Email not verified yet')).toBeInTheDocument();
    expect(within(sunil).getByRole('button', { name: 'Approve' })).toBeEnabled();

    await userEvent.click(within(neha).getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Student record')).toHaveValue('stu-2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(approved).toEqual({ student_id: 'stu-2' }));
  });

  it('approves a student without a record by creating one', async () => {
    startSignedIn();
    let approved: unknown;
    mockApi(
      base({
        '/api/v1/admin/signup-requests': () =>
          page([{ ...studentRequest, details: {}, student_matches: [] }]),
        '/api/v1/admin/academics/options': () =>
          ok({
            departments: [],
            courses: [
              {
                id: 'course-1',
                name: 'Diploma in Computer Engineering',
                code: 'CO',
                duration_semesters: 6,
                department_id: 'd-1',
              },
            ],
            academic_years: [],
            semesters: [],
            divisions: [],
            subjects: [],
          }),
        'POST /api/v1/admin/signup-requests/req-1/approve': ({ body }) => {
          approved = body;
          return ok({ id: 'req-1', status: 'approved', student_id: 'stu-9' });
        },
      }),
    );
    renderRoute('/signups');
    const row = (await screen.findByRole('heading', { name: 'Neha Patil' })).closest('li')!;
    // No warning that blocks the decision.
    expect(within(row).queryByText('No matching student record')).not.toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Student record')).toHaveValue('');
    await userEvent.selectOptions(await within(dialog).findByLabelText('Course'), 'course-1');
    await userEvent.type(within(dialog).getByLabelText('Admission number'), '2509001');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(approved).toEqual({ course_id: 'course-1', enrollment_no: '2509001' }),
    );
  });

  it('rejects with a reason', async () => {
    startSignedIn();
    let rejected: unknown;
    mockApi(
      base({
        '/api/v1/admin/signup-requests': () => page([studentRequest]),
        'POST /api/v1/admin/signup-requests/req-1/reject': ({ body }) => {
          rejected = body;
          return ok({ id: 'req-1', status: 'rejected' });
        },
      }),
    );
    renderRoute('/signups');
    const row = (await screen.findByRole('heading', { name: 'Neha Patil' })).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Reason (optional)'), 'Not on our rolls.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(rejected).toEqual({ reason: 'Not on our rolls.' }));
  });

  it('approves a parent link from the second tab', async () => {
    startSignedIn();
    let approved: unknown;
    mockApi(
      base({
        '/api/v1/admin/signup-requests': () => page([]),
        '/api/v1/admin/link-requests': () => page([link]),
        'POST /api/v1/admin/link-requests/lr-1/approve': ({ body }) => {
          approved = body;
          return ok({ id: 'lr-1', status: 'approved' });
        },
      }),
    );
    renderRoute('/signups');
    await userEvent.click(await screen.findByRole('tab', { name: 'Parent links' }));
    const row = (await screen.findByRole('heading', { name: /Sunil Patil → Rohan Patil/ })).closest(
      'li',
    )!;
    expect(within(row).getByText('1 of 4')).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByLabelText('Primary guardian'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve link' }));
    await waitFor(() =>
      expect(approved).toEqual({ is_primary: true, receives_notifications: true }),
    );
  });

  it('removes a guardian a student asked about, with a note', async () => {
    startSignedIn();
    let decided: unknown;
    mockApi(
      base({
        '/api/v1/admin/signup-requests': () => page([]),
        '/api/v1/admin/guardian-removals': () =>
          page([
            {
              id: 'gr-1',
              status: 'pending',
              reason: 'Not my guardian.',
              created_at: '2026-12-15T05:00:00+00:00',
              decided_at: null,
              decision_note: null,
              decided_by_name: null,
              student_id: 'stu-1',
              student_name: 'Neha Patil',
              enrollment_no: '2501002',
              parent_id: 'par-2',
              parent_name: 'Ramesh Patil',
              relationship: 'guardian',
              still_linked: true,
            },
          ]),
        'POST /api/v1/admin/guardian-removals/gr-1/approve': ({ body }) => {
          decided = body;
          return ok({ id: 'gr-1', status: 'approved' });
        },
      }),
    );
    renderRoute('/signups');
    await userEvent.click(await screen.findByRole('tab', { name: 'Guardian removals' }));
    const row = (
      await screen.findByRole('heading', { name: 'Neha Patil asks to remove Ramesh Patil' })
    ).closest('li')!;
    expect(within(row).getByText('Not my guardian.')).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Remove guardian' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Note for the student/), 'Checked.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove guardian' }));
    await waitFor(() => expect(decided).toEqual({ note: 'Checked.' }));
  });

  it('admins turn new accounts on with one switch', async () => {
    startSignedIn();
    let saved: unknown;
    mockApi(
      base({
        '/api/v1/admin/signup-requests': () => page([]),
        'PUT /api/v1/admin/signup-settings': ({ body }) => {
          saved = body;
          return ok({ ...SETTINGS, ...(body as object) });
        },
      }),
    );
    renderRoute('/signups');
    await userEvent.click(await screen.findByLabelText('Let people create accounts'));
    await waitFor(() => expect(saved).toEqual({ signup_enabled: true }));
    expect(await screen.findByLabelText('Let people create accounts')).toBeChecked();

    // Automatic verification reminders: off by default, then turned on.
    const auto = screen.getByLabelText(
      'Send automatic reminders to accounts with an unverified email',
    );
    expect(auto).not.toBeChecked();
    await userEvent.click(auto);
    await waitFor(() => expect(saved).toEqual({ verification_auto_reminders: true }));
    expect(await screen.findByText('Reminder settings saved.')).toBeVisible();

    // The delays and limits are saved together.
    const first = screen.getByLabelText('First reminder after (hours)');
    await userEvent.clear(first);
    await userEvent.type(first, '12');
    await userEvent.click(screen.getByRole('button', { name: 'Save reminder settings' }));
    await waitFor(() =>
      expect(saved).toEqual({
        verification_first_after_hours: 12,
        verification_second_after_hours: 72,
        verification_final_after_hours: 168,
        verification_cooldown_hours: 24,
        verification_max_reminders: 3,
      }),
    );
  });

  it('asks an applicant for more information', async () => {
    startSignedIn();
    let asked: unknown;
    mockApi(
      base({
        '/api/v1/admin/signup-requests': () => page([studentRequest]),
        'POST /api/v1/admin/signup-requests/req-1/request-info': ({ body }) => {
          asked = body;
          return ok({ id: 'req-1', status: 'needs_info' });
        },
      }),
    );
    renderRoute('/signups');
    const row = (await screen.findByRole('heading', { name: 'Neha Patil' })).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Ask for more information' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(within(dialog).getByText('Write what you need from them.')).toBeVisible();
    await userEvent.type(
      within(dialog).getByLabelText('What do you need?'),
      'Use the admission number on your ID card.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(asked).toEqual({ message: 'Use the admission number on your ID card.' }),
    );
  });

  it("shows the applicant's answer when the request comes back", async () => {
    startSignedIn();
    mockApi(
      base({
        '/api/v1/admin/signup-requests': () =>
          page([
            {
              ...studentRequest,
              review_note: 'Which admission number?',
              applicant_reply: 'It is 2501002.',
              replied_at: '2026-12-14T10:00:00Z',
            },
          ]),
      }),
    );
    renderRoute('/signups');
    const row = (await screen.findByRole('heading', { name: 'Neha Patil' })).closest('li')!;
    expect(within(row).getByText('Answered your question')).toBeVisible();
    expect(within(row).getByText('College asked')).toBeVisible();
    expect(within(row).getByText('Which admission number?')).toBeVisible();
    expect(within(row).getByText(/It is 2501002\./)).toBeVisible();
    expect(within(row).getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('still labels applications approved automatically before v3', async () => {
    startSignedIn();
    mockApi(
      base({
        '/api/v1/admin/signup-requests': () =>
          page([{ ...studentRequest, status: 'approved', auto_approved: true }]),
      }),
    );
    renderRoute('/signups');
    expect(await screen.findByText('Approved automatically (before v3)')).toBeInTheDocument();
  });

  it('shows why the switch could not be saved', async () => {
    startSignedIn();
    mockApi(
      base({
        '/api/v1/admin/signup-requests': () => page([]),
        'PUT /api/v1/admin/signup-settings': () =>
          fail(403, 'forbidden', 'Only college administrators can change this.'),
      }),
    );
    renderRoute('/signups');
    await userEvent.click(await screen.findByLabelText('Let people create accounts'));
    expect(
      await screen.findByText('Only college administrators can change this.'),
    ).toBeInTheDocument();
  });

  it('is hidden from staff without the permission', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': () => ok(users.teacher) });
    renderRoute('/signups');
    expect(
      await screen.findByRole('heading', { name: "You don't have access to this page" }),
    ).toBeInTheDocument();
  });
});
