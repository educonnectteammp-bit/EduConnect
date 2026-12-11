import type { CommunicationPreferences, CurrentUser } from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { healthy, mockApi, ok, renderRoute, startSignedIn, users } from './test/render';

const me = (user: CurrentUser) => () => ok(user);

function guardian(given: boolean): CommunicationPreferences {
  return {
    kind: 'guardian',
    name: 'Sunil Patil',
    categories: [
      { code: 'attendance', label: 'Attendance' },
      { code: 'fee', label: 'Fees' },
      { code: 'form', label: 'Forms' },
    ],
    email: {
      address: 'sunil@example.com',
      available: true,
      problem: null,
      all: true,
      categories: { attendance: true, fee: true, form: true },
      opt_out_source: null,
    },
    whatsapp: {
      number: '+919800000001',
      available: true,
      problem: null,
      consent: {
        given,
        status: given ? 'given' : 'no_consent',
        given_at: given ? '2026-12-08T05:00:00+00:00' : null,
        source: given ? 'portal' : null,
        for_number: given ? '+919800000001' : null,
        opted_out_at: null,
        opt_out_source: null,
      },
      categories: { attendance: true, fee: true, form: true },
    },
    in_app: { always_on: true },
  };
}

describe('message settings', () => {
  it('turns WhatsApp on only after the parent agrees', async () => {
    startSignedIn();
    let sent: unknown;
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notification-preferences': () => ok(guardian(false)),
      'PUT /api/v1/me/notification-preferences': ({ body }) => {
        sent = body;
        return ok(guardian(true));
      },
    });
    renderRoute('/messages');

    await userEvent.click(await screen.findByRole('button', { name: 'Turn on WhatsApp messages' }));
    const dialog = await screen.findByRole('dialog', { name: 'Turn on WhatsApp messages?' });
    const confirm = within(dialog).getByRole('button', { name: 'Turn on WhatsApp' });
    expect(confirm).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /I agree/ }));
    await userEvent.click(confirm);

    await waitFor(() => expect(sent).toEqual({ whatsapp_consent: true }));
    expect(await screen.findByText(/You agreed through this portal/)).toBeInTheDocument();
  });

  it('switches off one email category', async () => {
    startSignedIn();
    let sent: unknown;
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.parent),
      '/api/v1/me/notification-preferences': () => ok(guardian(false)),
      'PUT /api/v1/me/notification-preferences': ({ body }) => {
        sent = body;
        return ok(guardian(false));
      },
    });
    renderRoute('/messages');

    await userEvent.click(await screen.findByRole('checkbox', { name: 'Forms' }));
    await waitFor(() => expect(sent).toEqual({ email: { form: false } }));
  });

  it('shows students only their email choices', async () => {
    startSignedIn();
    mockApi({
      ...healthy,
      '/api/v1/me': me(users.student),
      '/api/v1/me/notification-preferences': () =>
        ok({
          ...guardian(false),
          kind: 'student',
          categories: [{ code: 'exam', label: 'Results and examinations' }],
          whatsapp: null,
        }),
    });
    renderRoute('/messages');

    expect(
      await screen.findByRole('checkbox', { name: 'Results and examinations' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('WhatsApp')).not.toBeInTheDocument();
  });
});
