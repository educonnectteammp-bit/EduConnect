import type { CollegeAdministrator } from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fail, healthy, mockApi, ok, renderRoute, startSignedIn, users } from './test/render';

/** College administrators (A-214): the super admin's page for who runs each college. */

const asha: CollegeAdministrator = {
  id: 'adm-1',
  full_name: 'Asha Kulkarni',
  email: 'asha@example.org',
  phone: '+919822022222',
  designation: 'Principal',
  status: 'active',
  disabled_reason: null,
  last_login_at: '2026-12-20T09:00:00Z',
  created_at: '2026-12-01T09:00:00Z',
  removed_at: null,
  institution_id: 'inst-a',
  institution_name: 'Demo Polytechnic',
  institution_code: 'DEMO-POLY',
  open_queries: 2,
  other_admins: 0,
};
const invited: CollegeAdministrator = {
  ...asha,
  id: 'adm-2',
  full_name: 'Ravi Joshi',
  email: 'ravi@example.org',
  status: 'invited',
  last_login_at: null,
  open_queries: 0,
  other_admins: 1,
};
const removed: CollegeAdministrator = {
  ...asha,
  id: 'adm-3',
  full_name: 'Old Admin',
  status: 'disabled',
  removed_at: '2026-12-10T09:00:00Z',
};
const colleges = [
  { id: 'inst-a', name: 'Demo Polytechnic', code: 'DEMO-POLY', status: 'active', admin_count: 1 },
  { id: 'inst-b', name: 'Second College', code: 'DEMO-B', status: 'active', admin_count: 0 },
];

const PATH = '/api/v1/admin/administrators';
type Answers = Parameters<typeof mockApi>[0];

function open(items: CollegeAdministrator[], extra: Answers = {}, url = '/administrators') {
  startSignedIn();
  const spy = mockApi({
    ...healthy,
    '/api/v1/me': () => ok(users.superAdmin),
    '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 25, total: 0, unread: 0 }),
    '/api/v1/admin/institutions': () => ok(colleges),
    [`GET ${PATH}`]: () => ok(items, { page: 1, page_size: 25, total: items.length }),
    ...extra,
  });
  renderRoute(url);
  return spy;
}

async function manage(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: `Manage ${name}` }));
  return screen.findByRole('dialog', { name });
}

describe('college administrators', () => {
  it('lists them and names the colleges without one', async () => {
    open([asha, invited]);
    expect(await screen.findByRole('button', { name: 'Manage Asha Kulkarni' })).toBeVisible();
    expect(screen.getByRole('main')).toHaveTextContent('ravi@example.org');
    const warning = await screen.findByText('Colleges without an administrator');
    expect(warning.closest('[role=status]')).toHaveTextContent('Second College');
  });

  it('is closed to a college administrator', async () => {
    startSignedIn();
    const spy = mockApi({
      ...healthy,
      '/api/v1/me': () => ok(users.collegeAdmin),
      '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 25, total: 0, unread: 0 }),
    });
    renderRoute('/administrators');
    expect(await screen.findByRole('heading', { name: /access/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'College administrators' })).not.toBeInTheDocument();
    expect(spy.mock.calls.some(([url]) => String(url).includes(PATH))).toBe(false);
  });

  it('adds one, shows field problems and says where the email went', async () => {
    const bodies: unknown[] = [];
    open([asha], {
      [`POST ${PATH}`]: ({ body }) => {
        bodies.push(body);
        return bodies.length === 1
          ? fail(409, 'duplicate', 'In use.', { email: ['This email already has an account.'] })
          : ok({ ...invited, email: 'new@example.org', invite_sent: true });
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add administrator' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add administrator' });
    await userEvent.selectOptions(
      within(dialog).getByLabelText(/College/),
      await within(dialog).findByRole('option', { name: 'Second College (DEMO-B)' }),
    );
    await userEvent.type(within(dialog).getByLabelText(/Full name/), 'New Person');
    await userEvent.type(within(dialog).getByLabelText(/Email/), 'new@example.org');
    const submit = within(dialog).getByRole('button', { name: 'Add and send email' });
    await userEvent.click(submit);
    expect(
      await within(dialog).findByText('This email already has an account.'),
    ).toBeInTheDocument();
    await userEvent.click(submit);
    expect(await screen.findByText(/emailed to new@example.org/)).toBeInTheDocument();
    expect(bodies[1]).toEqual({
      institution_id: 'inst-b',
      full_name: 'New Person',
      email: 'new@example.org',
      phone: null,
      designation: null,
    });
  });

  it('edits without sending an unchanged email', async () => {
    let sent: unknown;
    open([asha], {
      [`PATCH ${PATH}/adm-1`]: ({ body }) => {
        sent = body;
        return ok(asha);
      },
    });
    const dialog = await manage('Asha Kulkarni');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog', { name: 'Edit administrator' });
    expect(within(form).queryByLabelText(/College/)).not.toBeInTheDocument();
    const role = within(form).getByLabelText(/Designation/);
    await userEvent.clear(role);
    await userEvent.type(role, 'Registrar');
    await userEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved')).toBeInTheDocument();
    expect(sent).toEqual({
      full_name: 'Asha Kulkarni',
      phone: '+919822022222',
      designation: 'Registrar',
    });
  });

  it('replaces one after saying what happens', async () => {
    let sent: unknown;
    open([asha], {
      [`POST ${PATH}/adm-1/replace`]: ({ body }) => {
        sent = body;
        return ok({ ...invited, invite_sent: false });
      },
    });
    const dialog = await manage('Asha Kulkarni');
    expect(within(dialog).queryByRole('button', { name: 'Resend email' })).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Replace' }));
    const form = await screen.findByRole('dialog', { name: 'Replace Asha Kulkarni' });
    expect(form).toHaveTextContent('takes over 2 open queries');
    await userEvent.type(within(form).getByLabelText(/Full name/), 'Ravi Joshi');
    await userEvent.type(within(form).getByLabelText(/Email/), 'ravi@example.org');
    await userEvent.click(within(form).getByRole('button', { name: 'Replace administrator' }));
    expect(await screen.findByText(/the email could not be sent/)).toBeInTheDocument();
    expect(sent).toMatchObject({ full_name: 'Ravi Joshi', email: 'ravi@example.org' });
  });

  it('removes one with a warning when the college is left without any', async () => {
    let sent: unknown;
    open([asha], {
      [`POST ${PATH}/adm-1/remove`]: ({ body }) => {
        sent = body;
        return ok(removed);
      },
    });
    const dialog = await manage('Asha Kulkarni');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove Asha Kulkarni?' });
    expect(confirm).toHaveTextContent('Demo Polytechnic will have no administrator');
    await userEvent.type(within(confirm).getByLabelText(/Reason/), 'Retired');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Asha Kulkarni was removed.')).toBeInTheDocument();
    expect(sent).toEqual({ reason: 'Retired' });
  });

  it('resends the email to someone who has not signed in', async () => {
    let calls = 0;
    open([invited], {
      [`POST ${PATH}/adm-2/invite`]: () => {
        calls += 1;
        return ok({ invite_sent: true });
      },
    });
    const dialog = await manage('Ravi Joshi');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resend email' }));
    expect(await screen.findByText('Sent to ravi@example.org.')).toBeInTheDocument();
    expect(calls).toBe(1);
  });

  it('offers only Restore for a removed one', async () => {
    let calls = 0;
    open(
      [removed],
      {
        [`POST ${PATH}/adm-3/restore`]: () => {
          calls += 1;
          return ok(asha);
        },
      },
      '/administrators?status=removed',
    );
    const dialog = await manage('Old Admin');
    expect(within(dialog).queryByRole('button', { name: 'Edit' })).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    const confirm = await screen.findByRole('dialog', { name: 'Restore Old Admin?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(calls).toBe(1));
  });

  it('deactivates through the users endpoint', async () => {
    let sent: unknown;
    open([invited], {
      'POST /api/v1/admin/users/adm-2/deactivate': ({ body }) => {
        sent = body;
        return ok({ id: 'adm-2', status: 'disabled' });
      },
    });
    const dialog = await manage('Ravi Joshi');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    const confirm = await screen.findByRole('dialog', { name: 'Deactivate Ravi Joshi?' });
    expect(confirm).not.toHaveTextContent('will have no administrator');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Deactivate' }));
    expect(await screen.findByText(/was deactivated and signed out/)).toBeInTheDocument();
    expect(sent).toBeDefined();
  });
});
