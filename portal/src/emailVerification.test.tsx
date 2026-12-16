import type { CurrentUser } from '@educonnect/api-client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { dashboard, emptyInbox, neha } from './test/fixtures';
import { fail, healthy, mockApi, ok, renderRoute, startSignedIn, users } from './test/render';

/** Optional email verification (design v3): the status always comes from the API. */

const student = users.student;
const waiting: CurrentUser = {
  ...users.parent,
  status: 'pending',
  limited: true,
  email_verified: false,
  email_verified_at: null,
  signup: { status: 'pending', note: null, created_at: '2026-12-14T09:00:00Z' },
};

function signedInAs(
  user: CurrentUser,
  extra: Record<string, Parameters<typeof mockApi>[0][string]>,
) {
  startSignedIn();
  return mockApi({
    ...healthy,
    '/api/v1/me': () => ok(user),
    '/api/v1/me/notifications': emptyInbox,
    '/api/v1/auth/sessions': () => ok([]),
    '/api/v1/me/link-code': () =>
      ok({
        code: '482913',
        updated_at: '2026-12-13T10:00:00Z',
        linked_guardians: 0,
        max_guardians: 4,
      }),
    '/api/v1/me/link-requests': () => ok([]),
    ...extra,
  });
}

describe('email verification in Account Settings', () => {
  it('an unverified person asks for the link and stays signed in', async () => {
    let asked = 0;
    signedInAs(student, {
      '/api/v1/auth/email-status': () =>
        ok({ email: student.email, verified: false, verified_at: null, pending_email: null }),
      'POST /api/v1/auth/send-verification': () => {
        asked += 1;
        return ok({
          message: `We sent a verification link to ${student.email}.`,
          email: student.email,
        });
      },
    });
    renderRoute('/account');
    expect(await screen.findByRole('heading', { name: 'Email Verification' })).toBeVisible();
    expect(await screen.findByText('Your email address is not verified.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Verify your email to help ensure you receive important college updates and account notifications.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Not verified')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Verify Email' }));
    expect(await screen.findByText(/We sent a verification link/)).toBeInTheDocument();
    expect(asked).toBe(1);
    expect(screen.getByRole('button', { name: 'Send the link again' })).toBeEnabled();
  });

  it('shows a verified email with its date and no button', async () => {
    signedInAs(student, {
      '/api/v1/auth/email-status': () =>
        ok({
          email: student.email,
          verified: true,
          verified_at: '2026-12-10T08:30:00Z',
          pending_email: null,
        }),
    });
    renderRoute('/account');
    expect(await screen.findByText('Verified')).toBeInTheDocument();
    expect(screen.getByText(/Verified on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verify Email' })).not.toBeInTheDocument();
  });

  it('changes the email only after the new address confirms it', async () => {
    let sent: unknown;
    let pendingEmail: string | null = null;
    signedInAs(student, {
      '/api/v1/auth/email-status': () =>
        ok({
          email: student.email,
          verified: true,
          verified_at: '2026-12-10T08:30:00Z',
          pending_email: pendingEmail,
        }),
      'POST /api/v1/auth/email/change': ({ body }) => {
        sent = body;
        pendingEmail = 'neha.new@example.org';
        return ok({
          message: 'We sent a link to neha.new@example.org.',
          pending_email: pendingEmail,
        });
      },
    });
    renderRoute('/account');
    await userEvent.click(await screen.findByRole('button', { name: 'Change email address' }));
    await userEvent.type(screen.getByLabelText('New email address'), 'neha.new@example.org');
    await userEvent.type(screen.getByLabelText('Your password'), 'Correct-pass1');
    await userEvent.click(screen.getByRole('button', { name: 'Send confirmation link' }));
    expect(await screen.findByText('New email waiting for confirmation')).toBeInTheDocument();
    expect(sent).toEqual({ new_email: 'neha.new@example.org', password: 'Correct-pass1' });
  });

  it('shows the reason when the email service refuses', async () => {
    signedInAs(student, {
      '/api/v1/auth/email-status': () =>
        ok({ email: student.email, verified: false, verified_at: null, pending_email: null }),
      'POST /api/v1/auth/send-verification': () =>
        fail(429, 'rate_limited', 'Too many requests. Try again in a few minutes.'),
    });
    renderRoute('/account');
    await userEvent.click(await screen.findByRole('button', { name: 'Verify Email' }));
    expect(await screen.findByText(/Too many requests/)).toBeInTheDocument();
  });
});

describe('the link from the email', () => {
  it('hands the token to the API and shows the result', async () => {
    let sent: unknown;
    mockApi({
      'POST /api/v1/auth/verify-email-callback': ({ body }) => {
        sent = body;
        return ok({
          status: 'verified',
          message: 'Your email address has been verified successfully!',
        });
      },
    });
    renderRoute('/verify-email?token_hash=abc123&type=signup&u=profile-1');
    expect(
      await screen.findByText('Your email address has been verified successfully!'),
    ).toBeInTheDocument();
    expect(sent).toEqual({ token_hash: 'abc123', type: 'signup', u: 'profile-1' });
    expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });

  it('explains an expired or used link', async () => {
    mockApi({
      'POST /api/v1/auth/verify-email-callback': () =>
        fail(
          400,
          'invalid_link',
          'This link has expired or was already used. Send a new one from Account Settings.',
        ),
    });
    renderRoute('/verify-email?token_hash=old&type=signup');
    expect(await screen.findByText('Link not accepted')).toBeInTheDocument();
    expect(screen.getByText(/expired or was already used/)).toBeInTheDocument();
  });

  it('says so when the link is cut short, without calling the API', async () => {
    const spy = mockApi({});
    renderRoute('/verify-email?type=signup');
    expect(await screen.findByText(/This link is not complete/)).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('an account waiting for approval', () => {
  it('is sent home from college pages and never asks for college data', async () => {
    const spy = signedInAs(waiting, {
      '/api/v1/auth/email-status': () =>
        ok({ email: waiting.email, verified: false, verified_at: null, pending_email: null }),
    });
    renderRoute('/fees');
    expect(await screen.findAllByText('Waiting for College Approval')).not.toHaveLength(0);
    const calls = spy.mock.calls.map(([input]) => new URL(String(input)).pathname);
    expect(
      calls.some((p) => p.startsWith('/api/v1/portal') || p.startsWith('/api/v1/students')),
    ).toBe(false);
  });

  it('shows a friendly waiting home with the details and how to reach the college', async () => {
    signedInAs(
      {
        ...users.student,
        status: 'pending',
        limited: true,
        email_verified: false,
        email_verified_at: null,
        signup: {
          status: 'pending',
          note: null,
          created_at: '2026-12-14T09:00:00Z',
          enrollment_no: '2501002',
          reply: null,
          replied_at: null,
          college_contact: { phone: '+912025550100', email: 'office@college.example' },
        },
      },
      {
        '/api/v1/auth/email-status': () =>
          ok({ email: 'x@example.org', verified: false, verified_at: null, pending_email: null }),
      },
    );
    renderRoute('/');
    expect(await screen.findByRole('heading', { name: 'Welcome to EduConnect!' })).toBeVisible();
    expect(screen.getByText(/Your college is reviewing your details/)).toBeInTheDocument();
    expect(screen.getByText(/We'll notify you when your account is approved/)).toBeInTheDocument();
    expect(screen.getByText('2501002')).toBeInTheDocument();
    expect(screen.getByText('Registered on')).toBeInTheDocument();
    expect(screen.getAllByText('Waiting for College Approval')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'office@college.example' })).toHaveAttribute(
      'href',
      'mailto:office@college.example',
    );
    expect(screen.getByRole('link', { name: '+912025550100' })).toBeInTheDocument();
  });

  it('answers the college when it asks for more information', async () => {
    let me: CurrentUser = {
      ...waiting,
      signup: {
        status: 'needs_info',
        note: 'Which child is in the first year?',
        created_at: '2026-12-14T09:00:00Z',
        reply: null,
        replied_at: null,
      },
    };
    let sent: unknown;
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': () => ok(me),
      '/api/v1/me/notifications': emptyInbox,
      '/api/v1/me/link-requests': () => ok([]),
      '/api/v1/auth/email-status': () =>
        ok({ email: waiting.email, verified: false, verified_at: null, pending_email: null }),
      'POST /api/v1/me/signup/reply': ({ body }) => {
        sent = body;
        me = {
          ...me,
          signup: {
            ...me.signup!,
            status: 'pending',
            reply: 'Neha, first year',
            replied_at: '2026-12-14T10:00:00Z',
          },
        };
        return ok({ id: 'r1', status: 'pending', replied_at: '2026-12-14T10:00:00Z' });
      },
    });
    renderRoute('/');
    expect(await screen.findByText('The college needs more information')).toBeInTheDocument();
    expect(screen.getByText('Which child is in the first year?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    expect(screen.getByText('Write your answer.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Your answer'), 'Neha, first year');
    await userEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    expect(await screen.findByText(/Thank you for your answer/)).toBeInTheDocument();
    expect(sent).toEqual({ message: 'Neha, first year' });
  });

  it('the spec dashboard addresses open the portal home', async () => {
    signedInAs(student, {
      '/api/v1/portal/dashboard': () => ok(dashboard([neha])),
    });
    renderRoute('/student/dashboard');
    expect(
      await screen.findByRole('heading', { name: /Good (morning|afternoon|evening), Neha!/ }),
    ).toBeVisible();
  });
});
