import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { dashboard, neha, studentSummary } from './test/fixtures';
import { healthy, mockApi, ok, renderRoute, startSignedIn, users } from './test/render';

/** Phase 3 home: greeting, day counts, events, quick actions, bell (S-15..S-22). */

function signedIn(unread = 0) {
  const base = dashboard([neha], neha, 'STUDENT');
  const summary = studentSummary(neha);
  startSignedIn();
  mockApi({
    ...healthy,
    '/api/v1/me': () => ok(users.student),
    '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 1, total: unread, unread }),
    '/api/v1/me/class': () =>
      ok({ state: 'enrolled', current_class: null, request: null, semesters: [] }),
    '/api/v1/portal/dashboard': () =>
      ok({
        ...base,
        events: [
          {
            id: 'ev-1',
            title: 'Annual sports day',
            priority: 'normal',
            event_starts_at: '2026-12-20T04:30:00Z',
            event_ends_at: null,
            event_venue: 'College ground',
            published_at: '2026-12-10T04:30:00Z',
            is_read: false,
          },
        ],
        student: {
          ...summary,
          attendance: {
            ...summary.attendance,
            days: { working: 12, present: 10, absent: 1, leave: 1 },
          },
        },
      }),
  });
}

describe('student home', () => {
  it('greets the student and shows the overview', async () => {
    signedIn();
    renderRoute('/');
    expect(
      await screen.findByRole('heading', { name: /^Good (morning|afternoon|evening), Neha!$/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Here's your academic overview\./)).toBeInTheDocument();
    expect(
      await screen.findByText('12 working days · 10 present · 1 absent · 1 on leave'),
    ).toBeInTheDocument();
  });

  it('lists upcoming events and quick actions', async () => {
    signedIn();
    renderRoute('/');
    const event = await screen.findByRole('link', { name: /Annual sports day/ });
    expect(event).toHaveAttribute('href', '/events/ev-1');
    expect(event.closest('li')).toHaveTextContent('College ground');
    const actions = screen.getByRole('navigation', { name: 'Quick actions' });
    expect(within(actions).getByRole('link', { name: 'Ask the Office' })).toHaveAttribute(
      'href',
      '/queries/new',
    );
    expect(within(actions).getByRole('link', { name: 'View attendance' })).toHaveAttribute(
      'href',
      `/attendance/${neha.id}`,
    );
  });

  it('shows the unread count on the bell', async () => {
    signedIn(4);
    renderRoute('/');
    const bell = await screen.findByRole('link', { name: 'Notifications, 4 unread' });
    expect(bell).toHaveAttribute('href', '/inbox');
    expect(within(bell).getByText('4')).toBeInTheDocument();
  });
});
