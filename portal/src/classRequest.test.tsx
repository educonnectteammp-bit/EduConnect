import type { MyClass } from '@educonnect/api-client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { emptyInbox } from './test/fixtures';
import { fail, healthy, mockApi, ok, renderRoute, startSignedIn, users } from './test/render';

/** A student chooses their class; the college confirms (A-195). */

const SEMESTERS: MyClass['semesters'] = [
  {
    id: 'sem3',
    name: 'Semester 3',
    number: 3,
    divisions: [
      { id: 'd3a', name: 'A' },
      { id: 'd3b', name: 'B' },
    ],
  },
  { id: 'sem5', name: 'Semester 5', number: 5, divisions: [{ id: 'd5a', name: 'A' }] },
];

function signedIn(
  myClass: () => MyClass,
  extra: Record<string, Parameters<typeof mockApi>[0][string]> = {},
) {
  startSignedIn();
  return mockApi({
    ...healthy,
    '/api/v1/me': () => ok(users.student),
    '/api/v1/me/notifications': emptyInbox,
    '/api/v1/auth/sessions': () => ok([]),
    '/api/v1/auth/email-status': () =>
      ok({ email: users.student.email, verified: true, verified_at: null, pending_email: null }),
    '/api/v1/me/link-code': () =>
      ok({
        code: '482913',
        updated_at: '2026-12-13T10:00:00Z',
        linked_guardians: 0,
        max_guardians: 4,
      }),
    '/api/v1/me/class': () => ok(myClass()),
    ...extra,
  });
}

describe('choosing my class', () => {
  it('asks to verify the email first', async () => {
    signedIn(() => ({ state: 'verify_email', current_class: null, request: null, semesters: [] }));
    renderRoute('/account');
    expect(await screen.findByText('Verify your email first')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to the college' })).toBeNull();
  });

  it('sends the chosen class and shows it waiting for the college', async () => {
    let state: MyClass = {
      state: 'choose',
      current_class: null,
      request: null,
      semesters: SEMESTERS,
    };
    let sent: unknown;
    signedIn(() => state, {
      'POST /api/v1/me/class-request': ({ body }) => {
        sent = body;
        state = {
          state: 'requested',
          current_class: null,
          semesters: [],
          request: {
            id: 'cr1',
            status: 'pending',
            semester: 'Semester 3',
            division: 'B',
            roll_no: 7,
            created_at: '2026-12-14T10:00:00Z',
            review_note: null,
          },
        };
        return ok({ id: 'cr1', state: 'requested', request: state.request });
      },
    });
    renderRoute('/account');
    await screen.findByRole('heading', { name: 'My class' });
    await userEvent.click(screen.getByRole('button', { name: 'Send to the college' }));
    expect(screen.getByText('Choose your semester.')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Semester'), 'sem3');
    await userEvent.selectOptions(screen.getByLabelText('Division'), 'd3b');
    await userEvent.type(screen.getByLabelText('Roll number'), '7');
    await userEvent.click(screen.getByRole('button', { name: 'Send to the college' }));
    expect(await screen.findByText('Waiting for the college to confirm')).toBeInTheDocument();
    expect(sent).toEqual({ semester_id: 'sem3', division_id: 'd3b', roll_no: 7 });
  });

  it('shows a taken roll number next to the field', async () => {
    signedIn(
      () => ({ state: 'choose', current_class: null, request: null, semesters: SEMESTERS }),
      {
        'POST /api/v1/me/class-request': () =>
          fail(422, 'validation_error', 'Invalid', {
            roll_no: ['This roll number is already taken in this division.'],
          }),
      },
    );
    renderRoute('/account');
    await screen.findByRole('heading', { name: 'My class' });
    await userEvent.selectOptions(screen.getByLabelText('Semester'), 'sem3');
    await userEvent.selectOptions(screen.getByLabelText('Division'), 'd3a');
    await userEvent.type(screen.getByLabelText('Roll number'), '1');
    await userEvent.click(screen.getByRole('button', { name: 'Send to the college' }));
    expect(
      await screen.findByText('This roll number is already taken in this division.'),
    ).toBeInTheDocument();
  });

  it('shows the class once the college confirmed it', async () => {
    signedIn(() => ({
      state: 'enrolled',
      current_class: { semester: 'Semester 3', division: 'B', roll_no: 9 },
      request: null,
      semesters: [],
    }));
    renderRoute('/account');
    expect(await screen.findByText(/To change it, ask the college office/)).toBeInTheDocument();
  });
});
