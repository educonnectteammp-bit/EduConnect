import type { CurrentUser, UserSummary } from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { session } from './lib/api';
import {
  apiAnswers,
  fail,
  healthy,
  mockApi,
  ok,
  renderRoute,
  requestsMade,
  startSignedIn,
  tokens,
  users,
} from './test/render';

const me = (user: CurrentUser) => () => ok(user);

/** Every link of the main menu, opening the groups that are folded (long menus). */
async function navLinks() {
  const nav = screen.getAllByRole('navigation', { name: 'Main' })[0]!;
  for (const group of within(nav).queryAllByRole('button', { expanded: false })) {
    await userEvent.click(group);
  }
  return within(nav)
    .getAllByRole('link')
    .map((link) => link.getAttribute('href'));
}

describe('sign-in', () => {
  it('sends signed-out visitors to the sign-in page and back after signing in', async () => {
    const fetch = mockApi({
      ...healthy,
      'POST /api/v1/auth/login': ({ body }) => {
        expect(body).toEqual({
          login: 'admin@college.edu',
          password: 'Correct-pass1',
          app: 'staff',
        });
        return ok({ ...tokens, user: users.collegeAdmin });
      },
      '/api/v1/admin/users': () => ok([], { page: 1, page_size: 25, total: 0 }),
    });
    renderRoute('/users');

    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Email or mobile number'), 'admin@college.edu');
    await userEvent.type(screen.getByLabelText('Password'), 'Correct-pass1');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    // The Users page is a lazy route: its first (cold) import can exceed the default
    // 1 s wait when the whole workspace runs at once.
    expect(
      await screen.findByRole('heading', { name: 'Users' }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(session.get()?.access_token).toBe('access-token');
    // The list is asked for just after the heading appears.
    await waitFor(() =>
      expect(requestsMade(fetch)).toContain('GET /api/v1/admin/users?page=1&page_size=25'),
    );
  });

  it('checks the form before calling the API', async () => {
    const fetch = mockApi({});
    renderRoute('/login');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(screen.getByLabelText('Email or mobile number')).toHaveAccessibleDescription(
      'Enter your email or mobile number.',
    );
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('Enter your password.');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows the reason a sign-in was refused', async () => {
    mockApi({
      'POST /api/v1/auth/login': () =>
        fail(401, 'invalid_credentials', 'The email or password is incorrect.'),
    });
    renderRoute('/login');
    await userEvent.type(screen.getByLabelText('Email or mobile number'), 'admin@college.edu');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-pass-1');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The email or password is incorrect.',
    );
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(session.get()).toBeNull();
  });

  it('refuses to redirect to another site after signing in', async () => {
    mockApi({
      ...healthy,
      'POST /api/v1/auth/login': () => ok({ ...tokens, user: users.collegeAdmin }),
      '/api/v1/admin/dashboard': () => fail(503, 'unavailable', 'Try later.'),
    });
    const { router } = renderRoute('/login?next=//evil.example/phish');
    await userEvent.type(screen.getByLabelText('Email or mobile number'), 'admin@college.edu');
    await userEvent.type(screen.getByLabelText('Password'), 'Correct-pass1');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await screen.findByRole('heading', { name: 'Dashboard' });
    expect(router.state.location.pathname).toBe('/');
  });

  it('explains when the server ended the session', async () => {
    startSignedIn();
    mockApi({
      '/api/v1/me': () =>
        fail(401, 'session_revoked', 'Your session has expired. Please sign in again.'),
    });
    renderRoute('/');

    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'This session was ended from another device or by an administrator.',
    );
    expect(session.get()).toBeNull();
  });

  it('signs out and returns to the sign-in page', async () => {
    startSignedIn();
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.collegeAdmin),
      'POST /api/v1/auth/logout': () => ok({ signed_out: true }),
    });
    renderRoute('/');
    await userEvent.click(
      await screen.findByRole('button', {
        name: `Account menu for ${users.collegeAdmin.full_name}`,
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(session.get()).toBeNull();
    expect(requestsMade(fetch)).toContain('POST /api/v1/auth/logout');
  });

  it('keeps the session when the API is unreachable and offers a retry', async () => {
    startSignedIn();
    mockApi({});
    renderRoute('/');

    expect(await screen.findByRole('heading', { name: "We can't reach EduConnect" })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(session.get()).not.toBeNull();
  });
});

describe('role-based screens', () => {
  it('shows administrators their institution tools', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.collegeAdmin),
      '/api/v1/admin/dashboard': () => fail(503, 'unavailable', 'Try later.'),
    });
    renderRoute('/');

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(await navLinks()).toEqual([
      '/',
      '/analytics',
      '/reports',
      '/attendance',
      '/attendance/records',
      '/attendance/reports',
      '/attendance/shortages',
      '/exams',
      '/marks',
      '/exam-reports',
      '/fees',
      '/fees/structures',
      '/fees/payments',
      '/fees/reports',
      '/notices',
      '/announcements',
      '/forms',
      '/documents',
      '/queries',
      '/notifications',
      '/reminders',
      '/students',
      '/students/import',
      '/teachers',
      '/assignments',
      '/parents',
      '/class-requests',
      '/contact-requests',
      '/academics/departments',
      '/academics/courses',
      '/academics/academic-years',
      '/academics/semesters',
      '/academics/divisions',
      '/academics/subjects',
      '/college',
      '/users',
      '/accounts',
      '/roles',
      '/audit',
      '/account',
      '/system',
    ]);
  });

  it('shows teachers their classes and no user administration', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.teacher),
      '/api/v1/teacher/assignments': () =>
        ok([
          {
            id: 'ta-1',
            assignment_type: 'subject',
            division_id: 'div-1',
            division_name: 'A',
            semester_number: 3,
            course_name: 'Diploma in Computer Engineering',
            academic_year: '2026-27',
            subject_id: 'sub-1',
            subject_code: 'DSU',
            subject_name: 'Data Structures Using C',
            student_count: 2,
          },
        ]),
    });
    renderRoute('/classes');

    expect(await screen.findByRole('heading', { name: 'My classes' })).toBeInTheDocument();
    expect(await navLinks()).toEqual([
      '/',
      '/classes',
      '/attendance',
      '/attendance/records',
      '/attendance/reports',
      '/attendance/shortages',
      '/marks',
      '/exam-reports',
      '/notices',
      '/queries',
      '/students',
      '/account',
      '/system',
    ]);
    expect(await screen.findByText('DSU · Data Structures Using C')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View students of Division A' })).toHaveAttribute(
      'href',
      '/classes/div-1',
    );
  });

  it('blocks a teacher who opens the users page directly', async () => {
    startSignedIn();
    const fetch = mockApi({ ...healthy, '/api/v1/me': me(users.teacher) });
    renderRoute('/users');

    expect(
      await screen.findByRole('heading', { name: "You don't have access to this page" }),
    ).toBeInTheDocument();
    expect(requestsMade(fetch).some((r) => r.includes('/admin/users'))).toBe(false);
  });

  it('blocks parents and students from the staff app', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.parent) });
    renderRoute('/');
    expect(
      await screen.findByRole('heading', { name: "You don't have access to this page" }),
    ).toBeInTheDocument();
  });

  it('shows a not-found page when a student is outside the viewer’s scope', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.teacher),
      '/api/v1/students/stu-9': () => fail(404, 'not_found', 'Student not found.'),
    });
    renderRoute('/students/stu-9');
    expect(await screen.findByRole('heading', { name: 'Student not found' })).toBeInTheDocument();
  });
});

describe('user administration', () => {
  const account = (overrides: Partial<UserSummary>): UserSummary => ({
    id: 'u-1',
    email: 'priya@college.edu',
    full_name: 'Priya Shah',
    phone: null,
    role: 'TEACHER',
    status: 'active',
    disabled_at: null,
    disabled_reason: null,
    last_login_at: null,
    created_at: '2026-11-01T00:00:00+00:00',
    institution_id: 'inst-a',
    institution_name: 'Demo Polytechnic',
    ...overrides,
  });

  it('deactivates an account only after a named confirmation', async () => {
    startSignedIn();
    let list = [
      account({}),
      account({ id: users.collegeAdmin.id, full_name: 'Asha Kulkarni', role: 'COLLEGE_ADMIN' }),
      account({ id: 'u-3', full_name: 'Meera Joshi', role: 'COLLEGE_ADMIN' }),
    ];
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.collegeAdmin),
      '/api/v1/admin/users': () => ok(list, { page: 1, page_size: 25, total: list.length }),
      'POST /api/v1/admin/users/u-1/deactivate': ({ body }) => {
        expect(body).toEqual({ reason: 'Left the college' });
        list = [
          account({ status: 'disabled', disabled_reason: 'Left the college' }),
          ...list.slice(1),
        ];
        return ok(list[0]);
      },
    });
    renderRoute('/users');

    const row = (await screen.findByText('Priya Shah')).closest('tr')!;
    // Own account and other admins cannot be changed by a college administrator.
    expect(screen.getByText('This is you')).toBeInTheDocument();
    expect(screen.getByText('Super administrators manage admin accounts')).toBeInTheDocument();

    await userEvent.click(within(row).getByRole('button', { name: 'Deactivate' }));
    const dialog = screen.getByRole('dialog', { name: 'Deactivate Priya Shah?' });
    await userEvent.type(within(dialog).getByLabelText('Reason (optional)'), 'Left the college');
    expect(requestsMade(fetch).some((r) => r.startsWith('POST'))).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate Priya Shah' }));

    expect(
      await screen.findByText('Priya Shah was deactivated and signed out everywhere.'),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        within(screen.getByText('Priya Shah').closest('tr')!).getByText('Deactivated'),
      ).toBeVisible(),
    );
  });

  it('shows the API refusal when a change is not allowed', async () => {
    startSignedIn();
    const list = [account({})];
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.collegeAdmin),
      '/api/v1/admin/users': () => ok(list, { page: 1, page_size: 25, total: 1 }),
      'POST /api/v1/admin/users/u-1/deactivate': () =>
        fail(403, 'forbidden', 'You do not have permission to do this.'),
    });
    renderRoute('/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate Priya Shah' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You do not have permission to do this.',
    );
  });
});

describe('password reset', () => {
  it('needs the token from the email link', () => {
    mockApi({});
    renderRoute('/reset-password');
    expect(screen.getByText('This reset link is incomplete')).toBeInTheDocument();
  });

  it('checks the new password and sends it with the token', async () => {
    const fetch = mockApi({
      'POST /api/v1/auth/password/reset': ({ body }) => {
        expect(body).toEqual({ token_hash: 'abc123', new_password: 'New-passw0rd' });
        return ok({ message: 'Password updated.' });
      },
    });
    renderRoute('/reset-password?token_hash=abc123&type=recovery');

    await userEvent.type(screen.getByLabelText('New password'), 'short1');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'short2');
    await userEvent.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(screen.getByLabelText('New password')).toHaveAccessibleDescription(
      /Use at least 10 characters\./,
    );
    expect(screen.getByLabelText('Confirm new password')).toHaveAccessibleDescription(
      'The passwords do not match.',
    );
    expect(fetch).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText('New password'));
    await userEvent.type(screen.getByLabelText('New password'), 'New-passw0rd');
    await userEvent.clear(screen.getByLabelText('Confirm new password'));
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'New-passw0rd');
    await userEvent.click(screen.getByRole('button', { name: 'Save new password' }));

    expect(await screen.findByText('Password changed')).toBeInTheDocument();
  });

  it('never reveals whether an email has an account', async () => {
    mockApi({
      'POST /api/v1/auth/password/forgot-code': ({ body }) => {
        expect(body).toEqual({ login: 'someone@college.edu' });
        return json202();
      },
    });
    renderRoute('/forgot-password');
    await userEvent.type(screen.getByLabelText('Email or mobile number'), 'someone@college.edu');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByText('Check your email.')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Enter the code' })).toBeVisible();
  });

  it('resets a password with the emailed code in four steps', async () => {
    mockApi({
      'POST /api/v1/auth/password/forgot-code': () => json202(),
      'POST /api/v1/auth/password/check-code': ({ body }) => {
        if ((body as { code: string }).code !== '482913') {
          return fail(
            422,
            'invalid_code',
            'That code is not right. Check the email and try again.',
          );
        }
        return ok({ valid: true });
      },
      'POST /api/v1/auth/password/reset-code': ({ body }) => {
        expect(body).toEqual({
          login: '9876543210',
          code: '482913',
          new_password: 'New-passw0rd-77',
        });
        return ok({ message: 'Your password has been updated successfully.' });
      },
    });
    renderRoute('/forgot-password');
    await userEvent.type(screen.getByLabelText('Email or mobile number'), '9876543210');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await screen.findByRole('heading', { name: 'Enter the code' });
    expect(screen.getByRole('button', { name: /Send a new code in \d:\d\d/ })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Digit 1 of 6'), '111111');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/That code is not right/)).toBeVisible();
    await userEvent.type(screen.getByLabelText('Digit 1 of 6'), '482913');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'Choose a new password' });
    await userEvent.type(screen.getByLabelText('New password'), 'New-passw0rd-77');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'New-passw0rd-77');
    await userEvent.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(await screen.findByText('Your password has been updated successfully.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to Login' })).toHaveAttribute('href', '/login');
  });
});

function json202() {
  return new Response(
    JSON.stringify({ success: true, data: { message: 'Check your email.' }, request_id: 't' }),
    { status: 202, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('system screens', () => {
  it('shows live API, database and schema status', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.collegeAdmin) });
    renderRoute('/system');

    const list = await screen.findByRole('list', { name: 'Service status' });
    expect(await within(list).findByText('EduConnect API')).toBeInTheDocument();
    expect(within(list).getAllByText('Operational')).toHaveLength(3);
  });

  it('explains when the database is not configured', async () => {
    startSignedIn();
    mockApi({
      '/api/v1/health': apiAnswers.healthy,
      '/api/v1/health/ready': apiAnswers.notConfigured,
      '/api/v1/me': me(users.collegeAdmin),
    });
    renderRoute('/system');
    expect(await screen.findByText('DATABASE_URL is not set on the server.')).toBeInTheDocument();
  });

  it('renders a 404 page for unknown URLs', async () => {
    startSignedIn();
    mockApi({ ...healthy, '/api/v1/me': me(users.collegeAdmin) });
    renderRoute('/does-not-exist');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});

describe('account', () => {
  const sessions = [
    {
      id: 's-current',
      app: 'staff',
      ip_address: '10.0.0.5',
      user_agent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36',
      created_at: '2026-12-04T08:00:00+00:00',
      last_seen_at: '2026-12-04T10:00:00+00:00',
      current: true,
    },
    {
      id: 's-phone',
      app: 'staff',
      ip_address: '10.0.0.9',
      user_agent: 'Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile Safari/537.36',
      created_at: '2026-12-01T08:00:00+00:00',
      last_seen_at: '2026-12-02T10:00:00+00:00',
      current: false,
    },
  ];

  it('signs out another device after confirmation', async () => {
    startSignedIn();
    let list = sessions;
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.teacher),
      '/api/v1/auth/sessions': () => ok(list),
      'DELETE /api/v1/auth/sessions/s-phone': () => {
        list = sessions.slice(0, 1);
        return ok({ revoked: true });
      },
    });
    renderRoute('/account');

    expect(await screen.findByText('Chrome on Windows')).toBeInTheDocument();
    expect(screen.getByText('This device')).toBeInTheDocument();
    const phone = screen.getByText('Chrome on Android').closest('li')!;
    await userEvent.click(within(phone).getByRole('button', { name: 'Sign out' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out device' }),
    );

    await waitFor(() => expect(screen.queryByText('Chrome on Android')).not.toBeInTheDocument());
    expect(requestsMade(fetch)).toContain('DELETE /api/v1/auth/sessions/s-phone');
  });

  it('names devices and signs out every other device but this one', async () => {
    startSignedIn();
    const named = [
      {
        ...sessions[0],
        device_name: 'Windows computer',
        device_type: 'computer',
        client: 'Chrome browser',
      },
      {
        ...sessions[1],
        app: 'mobile',
        device_name: 'Pixel 8',
        device_type: 'phone',
        client: 'EduConnect app',
      },
    ];
    let list = named;
    let body: unknown;
    const fetch = mockApi({
      ...healthy,
      '/api/v1/me': me(users.teacher),
      '/api/v1/auth/sessions': () => ok(list),
      'POST /api/v1/auth/logout': (req) => {
        body = req.body;
        list = named.slice(0, 1);
        return ok({ signed_out: true, sessions: 1 });
      },
    });
    renderRoute('/account');

    expect(await screen.findByText('Pixel 8')).toBeInTheDocument();
    expect(screen.getByText(/EduConnect app/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out all other devices' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out other devices' }),
    );
    expect(await screen.findByText(/One other device was signed out/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Pixel 8')).not.toBeInTheDocument());
    expect(body).toEqual({ scope: 'others' });
    // This device stays signed in.
    expect(screen.getByText('This device')).toBeInTheDocument();
    expect(requestsMade(fetch)).toContain('POST /api/v1/auth/logout');
    expect(screen.queryByRole('button', { name: 'Sign out all other devices' })).toBeNull();
  });

  it('changes the password and reports a wrong current password on its field', async () => {
    startSignedIn();
    let attempts = 0;
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.teacher),
      '/api/v1/auth/sessions': () => ok(sessions),
      'POST /api/v1/auth/password/change': ({ body }) => {
        attempts += 1;
        if (attempts === 1) {
          return fail(400, 'invalid_current_password', 'Your current password is incorrect.');
        }
        expect(body).toEqual({ current_password: 'Old-passw0rd', new_password: 'New-passw0rd' });
        return ok({ message: 'Password changed.' });
      },
    });
    renderRoute('/account');

    await userEvent.type(await screen.findByLabelText('Current password'), 'Wrong-passw0rd');
    await userEvent.type(screen.getByLabelText('New password'), 'New-passw0rd');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'New-passw0rd');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Current password')).toHaveAccessibleDescription(
        'Your current password is incorrect.',
      ),
    );

    await userEvent.clear(screen.getByLabelText('Current password'));
    await userEvent.type(screen.getByLabelText('Current password'), 'Old-passw0rd');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(
      await screen.findByText('Password changed. Other devices were signed out.'),
    ).toBeVisible();
    expect(screen.getByLabelText('Current password')).toHaveValue('');
  });
});
