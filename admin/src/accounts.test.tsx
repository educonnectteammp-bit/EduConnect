import type { AccountRow, VerificationSummary } from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fail, healthy, mockApi, ok, renderRoute, startSignedIn, users } from './test/render';

/** Account Management (design v3): every row and number comes from the API. */

const page = (items: unknown[]) => ok(items, { page: 1, page_size: 25, total: items.length });

const counts = (total: number, verified: number, pending = 0, active = 0) => ({
  total,
  verified,
  unverified: total - verified,
  pending_approval: pending,
  active,
});

const SUMMARY: VerificationSummary = {
  ...counts(10, 6, 3, 7),
  by_role: {
    student: counts(5, 3, 2, 3),
    parent: counts(3, 2, 1, 2),
    teacher: counts(2, 1, 0, 2),
  },
};

const unverifiedStudent: AccountRow = {
  id: 'p-1',
  full_name: 'Asha More',
  role: 'STUDENT',
  email: 'asha@example.org',
  phone: '9811122233',
  status: 'pending',
  institution_id: 'inst-a',
  institution_name: 'Demo Polytechnic',
  email_verified: false,
  email_verified_at: null,
  pending_email: null,
  identity_status: 'pending',
  approval_status: 'pending',
  created_at: '2026-12-14T09:00:00Z',
  last_login_at: '2026-12-14T09:00:05Z',
  student_id_no: '2501009',
  employee_no: null,
  reminders_sent: 0,
  last_reminder_at: null,
  last_reminder_ok: null,
};

const verifiedTeacher: AccountRow = {
  ...unverifiedStudent,
  id: 'p-2',
  full_name: 'Ravi Deshmukh',
  role: 'TEACHER',
  email: 'ravi@example.org',
  status: 'active',
  email_verified: true,
  email_verified_at: '2026-12-01T09:00:00Z',
  identity_status: 'verified',
  approval_status: 'approved',
  student_id_no: null,
  employee_no: 'EMP-7',
};

function base(extra: Record<string, Parameters<typeof mockApi>[0][string]> = {}) {
  return {
    ...healthy,
    '/api/v1/me': () => ok(users.collegeAdmin),
    '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 25, total: 0, unread: 0 }),
    '/api/v1/admin/accounts/verification-summary': () => ok(SUMMARY),
    ...extra,
  };
}

describe('Account Management', () => {
  it('shows the four statuses apart, the counts and the chart', async () => {
    startSignedIn();
    mockApi(base({ '/api/v1/admin/accounts': () => page([unverifiedStudent, verifiedTeacher]) }));
    renderRoute('/accounts');
    expect(await screen.findByRole('heading', { name: 'Account Management' })).toBeVisible();
    const asha = (await screen.findByText('Asha More')).closest('tr')!;
    expect(within(asha).getByText('Not verified')).toBeInTheDocument();
    expect(within(asha).getByText('Not checked yet')).toBeInTheDocument();
    expect(within(asha).getByText('Pending approval')).toBeInTheDocument();
    expect(within(asha).getByText('Student ID 2501009')).toBeInTheDocument();
    const ravi = screen.getByText('Ravi Deshmukh').closest('tr')!;
    expect(within(ravi).getByText('Verified')).toBeInTheDocument();
    expect(within(ravi).getByText('Matched to a record')).toBeInTheDocument();
    // A verified email needs no reminder.
    expect(
      within(ravi).queryByRole('button', { name: 'Send Verification Reminder' }),
    ).not.toBeInTheDocument();

    expect(screen.getByText('Unverified emails')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'All accounts: 6 of 10 verified' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Teachers: 1 of 2 verified' })).toBeInTheDocument();
    expect(screen.getByText('60% of accounts have a verified email.')).toBeInTheDocument();
  });

  it('filters by view, search and date on the server', async () => {
    startSignedIn();
    const asked: string[] = [];
    mockApi(
      base({
        '/api/v1/admin/accounts': ({ url }) => {
          asked.push(url.search);
          return page([unverifiedStudent]);
        },
      }),
    );
    renderRoute('/accounts');
    await screen.findByText('Asha More');
    await userEvent.click(screen.getByRole('tab', { name: 'Unverified' }));
    await waitFor(() => expect(asked.at(-1)).toContain('email=unverified'));
    await userEvent.click(screen.getByRole('tab', { name: 'Teachers' }));
    await waitFor(() => expect(asked.at(-1)).toContain('role=teacher'));
    await userEvent.click(screen.getByRole('tab', { name: 'Pending Approval' }));
    await waitFor(() => expect(asked.at(-1)).toContain('approval=pending'));
    await userEvent.type(screen.getByLabelText('Search accounts'), 'EMP-7');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(asked.at(-1)).toContain('q=EMP-7'));
    await userEvent.type(screen.getByLabelText('Registered from'), '2026-12-01');
    await waitFor(() => expect(asked.at(-1)).toContain('since=2026-12-01'));
  });

  it('sends a reminder, and offers Retry when the email service failed', async () => {
    startSignedIn();
    let row = unverifiedStudent;
    let sends = 0;
    mockApi(
      base({
        '/api/v1/admin/accounts': () => page([row]),
        'POST /api/v1/admin/accounts/p-1/send-verification-reminder': () => {
          sends += 1;
          if (sends === 1) {
            row = { ...row, last_reminder_ok: false };
            return ok({
              id: 'r-1',
              reminder_type: 'manual',
              provider_accepted: false,
              delivery_status: 'failed',
              failure_reason: 'The email service did not answer.',
              sent_at: '2026-12-14T10:00:00Z',
              message:
                'The reminder could not be sent: The email service did not answer. You can retry.',
            });
          }
          row = { ...row, last_reminder_ok: true, reminders_sent: 1 };
          return ok({
            id: 'r-2',
            reminder_type: 'manual',
            provider_accepted: true,
            delivery_status: 'sent',
            failure_reason: null,
            sent_at: '2026-12-14T10:01:00Z',
            message: 'Reminder sent to asha@example.org.',
          });
        },
      }),
    );
    renderRoute('/accounts');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Send Verification Reminder' }),
    );
    expect(await screen.findByText(/could not be sent/)).toBeVisible();
    await userEvent.click(await screen.findByRole('button', { name: 'Retry reminder' }));
    expect(await screen.findByText('Reminder sent to asha@example.org.')).toBeVisible();
    expect(await screen.findByText('1 reminder')).toBeInTheDocument();
  });

  it('says why a reminder is refused (cooldown or cap)', async () => {
    startSignedIn();
    mockApi(
      base({
        '/api/v1/admin/accounts': () => page([unverifiedStudent]),
        'POST /api/v1/admin/accounts/p-1/send-verification-reminder': () =>
          fail(409, 'reminder_limit', 'A reminder was sent less than 24 hours ago.'),
      }),
    );
    renderRoute('/accounts');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Send Verification Reminder' }),
    );
    expect(await screen.findByText('A reminder was sent less than 24 hours ago.')).toBeVisible();
  });

  it('shows the reminder history', async () => {
    startSignedIn();
    mockApi(
      base({
        '/api/v1/admin/accounts': () => page([unverifiedStudent]),
        '/api/v1/admin/accounts/p-1/reminder-history': () =>
          ok({
            user_id: 'p-1',
            email: 'asha@example.org',
            email_verified: false,
            reminder_count: 1,
            reminders: [
              {
                id: 'r-2',
                user_id: 'p-1',
                email: 'asha@example.org',
                reminder_type: 'auto_first',
                provider_accepted: true,
                delivery_status: 'sent',
                failure_reason: null,
                sent_at: '2026-12-15T09:00:00Z',
                sent_by_name: 'Automatic',
              },
            ],
          }),
      }),
    );
    renderRoute('/accounts');
    await userEvent.click(await screen.findByRole('button', { name: 'History' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Automatic (first)')).toBeInTheDocument();
    expect(within(dialog).getByText('Accepted by the email service')).toBeInTheDocument();
  });

  it('is not offered to teachers', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': () => ok(users.teacher),
      '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 25, total: 0, unread: 0 }),
    });
    renderRoute('/accounts');
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
  });
});
