import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CurrentUser } from '@educonnect/api-client';
import { describe, expect, it } from 'vitest';
import { session } from './lib/api';
import { emptyInbox, neha } from './test/fixtures';
import {
  fail,
  healthy,
  mockApi,
  ok,
  renderRoute,
  startSignedIn,
  tokens,
  users,
  requestsMade,
} from './test/render';

const COLLEGE = [{ id: 'col-a', name: 'Demo Polytechnic', departments: [] }];
const PASSWORD = 'Good-passw0rd-1';

const CREATED = 'Account Created Successfully! Welcome to EduConnect!';

/** A self-made account: signed in at once, waiting for the college's approval. */
function pending(user: CurrentUser): CurrentUser {
  return {
    ...user,
    status: 'pending',
    limited: true,
    email_verified: false,
    email_verified_at: null,
    signup: { status: 'pending', note: null, created_at: '2026-12-14T09:00:00Z' },
  };
}

function created(user: CurrentUser) {
  return ok({ ...tokens, message: CREATED, user });
}

const unverified = (email: string) => () =>
  ok({ email, verified: false, verified_at: null, pending_email: null });

/** What the portal asks for once a waiting account lands on its home page. */
function waitingHome(user: CurrentUser) {
  return {
    ...healthy,
    '/api/v1/me': () => ok(user),
    '/api/v1/me/notifications': emptyInbox,
    '/api/v1/auth/email-status': unverified(user.email),
    '/api/v1/me/link-requests': () => ok([]),
  };
}

async function fillDetails(role: 'student' | 'parent', email: string) {
  await userEvent.type(await screen.findByLabelText('Full name'), 'Sunil Patil');
  if (role === 'student') {
    await userEvent.type(
      screen.getByLabelText('Admission number or student ID (optional)'),
      '2501002',
    );
  }
  await userEvent.type(screen.getByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Mobile number'), '9811122233');
  await userEvent.type(screen.getByLabelText('Password'), PASSWORD);
  await userEvent.type(screen.getByLabelText('Confirm password'), PASSWORD);
}

describe('creating an account (ADR-055, design v3: signed in at once)', () => {
  it('each role login links to creating that kind of account', async () => {
    mockApi({});
    renderRoute('/login?role=student');
    expect(await screen.findByRole('heading', { name: 'Student Login' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create Account' })).toHaveAttribute(
      'href',
      '/signup?role=student',
    );
  });

  it('a parent gives details, links two children and is signed in straight away', async () => {
    let sent: unknown;
    const parent = pending(users.parent);
    mockApi({
      ...waitingHome(parent),
      '/api/v1/auth/signup/colleges': () => ok(COLLEGE),
      'POST /api/v1/auth/signup': ({ body }) => {
        sent = body;
        return created(parent);
      },
    });
    renderRoute('/signup?role=parent');
    expect(await screen.findByRole('heading', { name: 'Create parent account' })).toBeVisible();
    expect(await screen.findByText('College: Demo Polytechnic')).toBeInTheDocument();
    expect(screen.getByText(/Step 1 of 2/)).toBeInTheDocument();

    // Checks before anything is sent.
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Enter your full name.')).toBeInTheDocument();
    expect(screen.getByText('Enter your mobile number.')).toBeInTheDocument();
    expect(screen.getByText('Choose a password.')).toBeInTheDocument();

    await fillDetails('parent', 'sunil@example.org');
    expect(screen.getByText(/Password strength:/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('heading', { name: 'Link your child' })).toBeVisible();
    await userEvent.type(screen.getByLabelText('Admission number'), '2501002');
    await userEvent.selectOptions(screen.getByLabelText("You are the child's"), 'father');
    await userEvent.click(screen.getByRole('button', { name: 'Add another child' }));
    const second = screen.getAllByRole('group').find((g) => g.textContent?.includes('Child 2'))!;
    await userEvent.click(
      second.querySelector('button')!, // "Use the child's 6-digit code instead"
    );
    const codeBoxes = screen.getAllByLabelText("Child's 6-digit code");
    await userEvent.type(codeBoxes[0]!, '73a1005');
    const relationships = screen.getAllByLabelText("You are the child's");
    await userEvent.selectOptions(relationships[1]!, 'father');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    // No code step: the home page welcomes them and says the college still has to approve.
    expect(await screen.findByText('Account Created Successfully!')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Welcome to EduConnect!' })).toBeInTheDocument();
    expect(screen.getAllByText('Waiting for College Approval')).toHaveLength(2);
    expect(session.get()).not.toBeNull();
    expect(sent).toEqual({
      college_id: 'col-a',
      role: 'parent',
      app: 'portal',
      full_name: 'Sunil Patil',
      email: 'sunil@example.org',
      phone: '9811122233',
      password: PASSWORD,
      children: [
        { admission_no: '2501002', relationship: 'father' },
        { code: '731005', relationship: 'father' },
      ],
    });
    // Email verification is offered, never required.
    expect(await screen.findByText('Your email address is not verified.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verify Email' })).toBeEnabled();
  });

  it('a student is signed in at once and sees only the waiting home', async () => {
    const student = pending(users.student);
    mockApi({
      ...waitingHome(student),
      '/api/v1/auth/signup/colleges': () => ok(COLLEGE),
      'POST /api/v1/auth/signup': () => created(student),
    });
    renderRoute('/signup?role=student');
    await fillDetails('student', 'neha@example.org');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Account Created Successfully!')).toBeInTheDocument();
    await waitFor(() => expect(session.get()).not.toBeNull());
    // College pages are not offered until the account is approved.
    expect(screen.queryByRole('link', { name: 'Fees' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Inbox' })).not.toHaveLength(0);
  });

  it('asks for the college when more than one is open', async () => {
    let sent: Record<string, unknown> = {};
    const student = pending(users.student);
    mockApi({
      ...waitingHome(student),
      '/api/v1/auth/signup/colleges': () =>
        ok([...COLLEGE, { id: 'col-b', name: 'Second Institute', departments: [] }]),
      'POST /api/v1/auth/signup': ({ body }) => {
        sent = body as Record<string, unknown>;
        return created(student);
      },
    });
    renderRoute('/signup?role=student');
    await fillDetails('student', 'neha@example.org');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findAllByText('Choose your college.')).not.toHaveLength(0);
    await userEvent.selectOptions(screen.getByLabelText('Your college'), 'col-b');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Account Created Successfully!')).toBeInTheDocument();
    expect(sent).toMatchObject({ college_id: 'col-b', role: 'student', enrollment_no: '2501002' });
  });

  it('needs only name, mobile number, email and password', async () => {
    let sent: Record<string, unknown> = {};
    const student = pending(users.student);
    mockApi({
      ...waitingHome(student),
      '/api/v1/auth/signup/colleges': () => ok(COLLEGE),
      'POST /api/v1/auth/signup': ({ body }) => {
        sent = body as Record<string, unknown>;
        return created(student);
      },
    });
    renderRoute('/signup?role=student');
    await userEvent.type(await screen.findByLabelText('Full name'), 'Asha More');
    await userEvent.type(screen.getByLabelText('Email'), 'new.student@example.org');
    await userEvent.type(screen.getByLabelText('Mobile number'), '9811122233');
    await userEvent.type(screen.getByLabelText('Password'), PASSWORD);
    await userEvent.type(screen.getByLabelText('Confirm password'), PASSWORD);
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Account Created Successfully!')).toBeInTheDocument();
    expect(sent).toEqual({
      college_id: 'col-a',
      role: 'student',
      app: 'portal',
      full_name: 'Asha More',
      email: 'new.student@example.org',
      phone: '9811122233',
      password: PASSWORD,
    });
  });

  it('falls back to the emailed link when the sign-in service wants a verified email', async () => {
    mockApi({
      '/api/v1/auth/signup/colleges': () => ok(COLLEGE),
      'POST /api/v1/auth/signup': () =>
        ok({
          message: 'Account Created Successfully! Open the link we emailed you, then log in.',
          email: 'neha@example.org',
          email_verification_required: true,
        }),
    });
    renderRoute('/signup?role=student');
    await fillDetails('student', 'neha@example.org');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Verify your email to log in')).toBeInTheDocument();
    expect(session.get()).toBeNull();
  });

  it('says when an email or mobile number already has an account', async () => {
    mockApi({
      '/api/v1/auth/signup/colleges': () => ok(COLLEGE),
      'POST /api/v1/auth/signup': () =>
        fail(422, 'validation_error', 'Some fields are missing or invalid.', {
          phone: [
            'This mobile number already has an EduConnect account. Log in with it, or use your own number.',
          ],
        }),
    });
    renderRoute('/signup?role=student');
    await fillDetails('student', 'neha@example.org');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText(/This mobile number already has an EduConnect account/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Account Created Successfully!')).not.toBeInTheDocument();
  });

  it('says plainly when no college is taking accounts', async () => {
    mockApi({ '/api/v1/auth/signup/colleges': () => ok([]) });
    renderRoute('/signup');
    expect(await screen.findByText('Not open yet')).toBeInTheDocument();
  });

  it('shows what the college records said about the form', async () => {
    mockApi({
      '/api/v1/auth/signup/colleges': () => ok(COLLEGE),
      'POST /api/v1/auth/signup': () =>
        fail(422, 'validation_error', 'Some fields are missing or invalid.', {
          enrollment_no: ['We could not find this admission number at the college.'],
        }),
    });
    renderRoute('/signup?role=student');
    await fillDetails('student', 'neha@example.org');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText('We could not find this admission number at the college.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Admission number or student ID (optional)')).toHaveValue(
      '2501002',
    );
  });

  it('checks that the two passwords match', async () => {
    mockApi({ '/api/v1/auth/signup/colleges': () => ok(COLLEGE) });
    renderRoute('/signup?role=student');
    await fillDetails('student', 'neha@example.org');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('The passwords do not match.')).toBeInTheDocument();
  });

  it('explains an unverified email at login when the sign-in service insists', async () => {
    mockApi({
      'POST /api/v1/auth/login': () =>
        fail(403, 'email_not_confirmed', 'Verify your email first: open the link we emailed you.'),
    });
    renderRoute('/login?role=student');
    await userEvent.type(
      await screen.findByLabelText('Email or mobile number'),
      'neha@example.org',
    );
    await userEvent.type(screen.getByLabelText('Password'), 'Correct-pass1');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Verify your email first')).toBeInTheDocument();
    expect(screen.queryByText('Could not log in')).not.toBeInTheDocument();
  });

  it('tells an applicant what the college needs and lets them apply again', async () => {
    mockApi({
      'POST /api/v1/auth/login': () =>
        fail(
          403,
          'account_needs_info',
          'The college needs more information: use your ID card number. Create your account again.',
        ),
    });
    renderRoute('/login?role=parent');
    await userEvent.type(await screen.findByLabelText('Email or mobile number'), '9811122233');
    await userEvent.type(screen.getByLabelText('Password'), 'Correct-pass1');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('The college needs more information')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create account again' })).toHaveAttribute(
      'href',
      '/signup?role=parent',
    );
  });
});

describe('link codes', () => {
  it('a student sees and regenerates their code', async () => {
    startSignedIn();
    let code = '482913';
    const card = (left: number) => ({
      code,
      status: 'active',
      expires_at: '2026-12-15T10:00:00+00:00',
      updated_at: '2026-12-13T10:00:00+00:00',
      valid_hours: 48,
      generations_left: left,
      linked_guardians: 1,
      max_guardians: 4,
    });
    mockApi({
      ...healthy,
      '/api/v1/me': () => ok(users.student),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/auth/sessions': () => ok([]),
      '/api/v1/me/guardians': () => ok({ guardians: [], removal_requests: [] }),
      '/api/v1/me/link-code': () => ok(card(4)),
      'POST /api/v1/me/link-code/regenerate': () => {
        code = '731005';
        return ok(card(3));
      },
    });
    renderRoute('/account');
    expect(await screen.findByText('482913')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Parent / Guardian Access' })).toBeInTheDocument();
    expect(screen.getByText(/1 of 4 guardians linked/)).toBeInTheDocument();
    expect(screen.getByText(/Works until/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Generate new code' }));
    const confirm = await screen.findAllByRole('button', { name: 'Generate new code' });
    await userEvent.click(confirm[confirm.length - 1]!);
    expect(await screen.findByText('731005')).toBeInTheDocument();
    expect(screen.getByText(/make 3 more today/)).toBeInTheDocument();
  });

  it('an expired code asks for a new one, and a student asks to remove a guardian', async () => {
    startSignedIn();
    let sent: unknown;
    const guardian = {
      parent_id: 'par-2',
      name: 'Sunita Patil',
      relationship: 'mother',
      is_primary: false,
      receives_notifications: true,
      linked_at: '2026-06-01T10:00:00+00:00',
      has_login: true,
      removal_request_id: null,
      removal_requested_at: null,
    };
    mockApi({
      ...healthy,
      '/api/v1/me': () => ok(users.student),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/auth/sessions': () => ok([]),
      '/api/v1/me/link-code': () =>
        ok({
          code: null,
          status: 'expired',
          expires_at: '2026-12-10T10:00:00+00:00',
          updated_at: '2026-12-08T10:00:00+00:00',
          valid_hours: 48,
          generations_left: 5,
          linked_guardians: 1,
          max_guardians: 4,
        }),
      '/api/v1/me/guardians': () => ok({ guardians: [guardian], removal_requests: [] }),
      'POST /api/v1/me/guardians/par-2/removal-request': ({ body }) => {
        sent = body;
        return ok({
          guardians: [{ ...guardian, removal_request_id: 'gr-1', removal_requested_at: 'x' }],
          removal_requests: [],
        });
      },
    });
    renderRoute('/account');
    expect(await screen.findByText('Your code has expired')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull();

    const list = await screen.findByRole('list', { name: 'Linked guardians' });
    expect(within(list).getByText('Sunita Patil')).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Ask to remove' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send request' }));
    expect(await within(dialog).findByText('Tell the college why.')).toBeInTheDocument();
    await userEvent.type(
      within(dialog).getByLabelText('Why should they be removed?'),
      'Not my guardian.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Removal asked')).toBeInTheDocument();
    expect(sent).toEqual({ reason: 'Not my guardian.' });
  });

  it('a parent adds a child by admission number', async () => {
    startSignedIn();
    let sent: unknown;
    mockApi({
      ...healthy,
      '/api/v1/me': () => ok(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/auth/sessions': () => ok([]),
      '/api/v1/me/link-requests': () => ok([]),
      'POST /api/v1/me/link-requests': ({ body }) => {
        sent = body;
        return ok({ id: 'lr-2', status: 'pending' });
      },
    });
    renderRoute('/account');
    await userEvent.type(await screen.findByLabelText('Admission number'), '2501002');
    await userEvent.selectOptions(screen.getByLabelText("You are the child's"), 'mother');
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText(/Request sent/)).toBeInTheDocument();
    expect(sent).toEqual({ admission_no: '2501002', relationship: 'mother' });
  });

  it('a parent sees the linked children in Settings', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': () => ok(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/auth/sessions': () => ok([]),
      '/api/v1/portal/students': () => ok([neha]),
      '/api/v1/me/link-requests': () => ok([]),
    });
    renderRoute('/account');
    expect(await screen.findByRole('link', { name: 'Neha Patil' })).toHaveAttribute(
      'href',
      '/students/stu-1',
    );
    expect(screen.getByText('Linked')).toBeInTheDocument();
  });

  it('a waiting parent sees no child and none is asked for', async () => {
    startSignedIn();
    const fetch = mockApi(waitingHome(pending(users.parent)));
    renderRoute('/');
    expect(await screen.findByRole('heading', { name: 'Your children' })).toBeInTheDocument();
    expect(await screen.findByText(/No child is linked yet/)).toBeInTheDocument();
    expect(requestsMade(fetch)).not.toContain('GET /api/v1/portal/students');
  });

  it('a parent sends a code and sees the request without the student name', async () => {
    startSignedIn();
    let sent: unknown;
    const requests: unknown[] = [];
    mockApi({
      ...healthy,
      '/api/v1/me': () => ok(users.parent),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/auth/sessions': () => ok([]),
      '/api/v1/me/link-requests': () => ok(requests),
      'POST /api/v1/me/link-requests': ({ body }) => {
        sent = body;
        requests.push({
          id: 'lr-1',
          relationship: 'father',
          status: 'pending',
          created_at: '2026-12-13T10:00:00+00:00',
          reviewed_at: null,
          review_note: null,
          student_name: null,
          student_id: null,
        });
        return ok({ id: 'lr-1', status: 'pending' });
      },
    });
    renderRoute('/account');
    await userEvent.click(await screen.findByRole('button', { name: 'Use 6-digit code' }));
    await userEvent.type(screen.getByLabelText("Child's 6-digit code"), '482913');
    await userEvent.selectOptions(screen.getByLabelText("You are the child's"), 'father');
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText(/Request sent/)).toBeInTheDocument();
    expect(sent).toEqual({ code: '482913', relationship: 'father' });
    await waitFor(() =>
      expect(screen.getByText('Student (shown once approved)')).toBeInTheDocument(),
    );
    expect(screen.getByText('Waiting for the college')).toBeInTheDocument();
  });
});
