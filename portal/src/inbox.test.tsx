import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  healthy,
  mockApi,
  ok,
  renderRoute,
  requestsMade,
  startSignedIn,
  users,
} from './test/render';

/** Phase 6: inbox search, categories, archive and sender (S-39..S-42); Events (S-44..S-46). */

const message = {
  id: 'r-1',
  title: 'Fee due soon',
  body: 'Semester fee due on 20 December',
  category: 'fee',
  priority: 'normal',
  created_at: '2026-12-14T04:30:00Z',
  read_at: null,
  archived_at: null,
  inbox_category: 'fees',
  sender: 'EduConnect Demo Polytechnic',
  automatic: true,
  attachment_count: 2,
  link: null,
};

describe('inbox', () => {
  it('searches, filters by category and archives a message', async () => {
    startSignedIn();
    let archived = false;
    const spy = mockApi({
      ...healthy,
      '/api/v1/me': () => ok(users.student),
      '/api/v1/me/notifications': ({ url }) =>
        url.searchParams.get('archived') === 'true' || archived
          ? ok([], { page: 1, page_size: 20, total: 0, unread: 0 })
          : ok([message], { page: 1, page_size: 20, total: 1, unread: 1 }),
      'POST /api/v1/me/notifications/r-1/archive': () => {
        archived = true;
        return ok({ archived: true });
      },
    });
    renderRoute('/inbox');
    const list = (await screen.findByText('Fee due soon')).closest('li')!;
    expect(
      within(list).getByText('From EduConnect Demo Polytechnic (automatic)'),
    ).toBeInTheDocument();
    expect(within(list).getByText('2 attachments')).toBeInTheDocument();
    expect(within(list).getByText('Fees')).toBeInTheDocument();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search messages' }), 'fee');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'fees');
    await waitFor(() =>
      expect(requestsMade(spy)).toContain(
        'GET /api/v1/me/notifications?page=1&page_size=20&q=fee&category=fees',
      ),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Archive: Fee due soon' }));
    await waitFor(() =>
      expect(requestsMade(spy)).toContain('POST /api/v1/me/notifications/r-1/archive'),
    );
    expect(await screen.findByText('Moved to Archived.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: 'Archived' }));
    await waitFor(() =>
      expect(requestsMade(spy).some((r) => r.includes('archived=true'))).toBe(true),
    );
  });
});

describe('events', () => {
  it('lists upcoming events with organiser and registration, and searches', async () => {
    startSignedIn();
    const spy = mockApi({
      ...healthy,
      '/api/v1/me': () => ok(users.student),
      '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 1, total: 0, unread: 0 }),
      '/api/v1/announcements/events': () =>
        ok([
          {
            id: 'ev-1',
            title: 'Tech fest',
            priority: 'important',
            category: 'event',
            event_starts_at: '2030-01-20T04:30:00Z',
            event_ends_at: null,
            event_venue: 'Main auditorium',
            event_organizer: 'Computer department',
            event_registration: 'Register with your class teacher.',
            summary: 'Projects and games.',
            attachment_count: 1,
            published_at: '2026-12-10T04:30:00Z',
            is_read: false,
          },
        ]),
    });
    renderRoute('/events');
    expect(await screen.findByRole('heading', { name: 'Events' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Events' });
    expect(within(list).getAllByRole('link', { name: 'Tech fest' })[0]).toHaveAttribute(
      'href',
      '/events/ev-1',
    );
    expect(within(list).getByText(/Computer department/)).toBeInTheDocument();
    expect(within(list).getByText(/Register with your class teacher/)).toBeInTheDocument();
    expect(within(list).getByText('Venue: Main auditorium')).toBeInTheDocument();
    expect(within(list).getByText('1 attachment')).toBeInTheDocument();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search events' }), 'fest');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() =>
      expect(requestsMade(spy)).toContain('GET /api/v1/announcements/events?q=fest'),
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Past' }));
    await waitFor(() =>
      expect(requestsMade(spy)).toContain('GET /api/v1/announcements/events?past=true&q=fest'),
    );
    // The event is in the future, so it is not listed under Past.
    expect(await screen.findByText('No events match your search.')).toBeInTheDocument();
  });
});
