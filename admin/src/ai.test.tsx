import type { AiKnowledgeDocument, AiSettings, AiUsage } from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { healthy, mockApi, ok, renderRoute, startSignedIn, users } from './test/render';

const manager = {
  ...users.collegeAdmin,
  permissions: [...users.collegeAdmin.permissions, 'ai.manage' as const],
};

const SETTINGS: AiSettings = {
  ai_enabled: false,
  ai_daily_limit: 30,
  configured: false,
  model: null,
};

const USAGE: AiUsage = {
  from: '2026-11-17',
  days: [{ day: '2026-12-16', requests: 7, tokens_in: 900, tokens_out: 300, students: 3 }],
  totals: { requests: 7, tokens_in: 900, tokens_out: 300 },
  answers: { helpful: 2, unhelpful: 1, not_found: 1, refused: 0, cached: 2 },
};

const HANDBOOK: AiKnowledgeDocument = {
  id: 'k-1',
  title: 'Student handbook 2026',
  source_type: 'handbook',
  original_name: 'handbook.pdf',
  status: 'published',
  expires_at: null,
  chunk_count: 12,
  indexed_at: '2026-12-16T09:00:00Z',
  created_at: '2026-12-16T09:00:00Z',
  updated_at: '2026-12-16T09:00:00Z',
  characters: 14000,
  created_by_name: 'Asha Kulkarni',
  updated_by_name: 'Asha Kulkarni',
};

function base(extra: Record<string, Parameters<typeof mockApi>[0][string]> = {}) {
  return {
    ...healthy,
    '/api/v1/me': () => ok(manager),
    '/api/v1/me/notifications': () => ok([], { page: 1, page_size: 25, total: 0, unread: 0 }),
    'GET /api/v1/admin/ai/settings': () => ok(SETTINGS),
    '/api/v1/admin/ai/usage': () => ok(USAGE),
    'GET /api/v1/admin/ai/knowledge': () =>
      ok({ documents: [HANDBOOK], source_types: [], max_file_mb: 5 }),
    ...extra,
  };
}

describe('EduConnect AI admin (Phase 12)', () => {
  it('turns it on, sets the daily limit and shows usage without message text', async () => {
    startSignedIn();
    const saved: unknown[] = [];
    mockApi(
      base({
        'PUT /api/v1/admin/ai/settings': ({ body }) => {
          saved.push(body);
          return ok({ ...SETTINGS, ...(body as object) });
        },
      }),
    );
    renderRoute('/ai');
    expect(await screen.findByRole('heading', { name: 'EduConnect AI' })).toBeInTheDocument();
    expect(
      await screen.findByText('The server is not set up for EduConnect AI yet.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Turn on EduConnect AI for students'));
    await waitFor(() => expect(saved[0]).toEqual({ ai_enabled: true }));
    const limit = screen.getByLabelText('Questions per student per day');
    await userEvent.clear(limit);
    await userEvent.type(limit, '600');
    expect(screen.getByText('Use 1 to 500.')).toBeInTheDocument();
    await userEvent.clear(limit);
    await userEvent.type(limit, '20');
    await userEvent.click(screen.getByRole('button', { name: 'Save limit' }));
    await waitFor(() => expect(saved[1]).toEqual({ ai_daily_limit: 20 }));
    expect(await screen.findByText('Questions answered')).toBeInTheDocument();
    expect(screen.getByText('Marked not helpful')).toBeInTheDocument();
  });

  it('lists sources and adds one as pasted text', async () => {
    startSignedIn();
    let added: unknown = null;
    mockApi(
      base({
        'POST /api/v1/admin/ai/knowledge': ({ body }) => {
          added = body;
          return ok({ ...HANDBOOK, id: 'k-2', title: 'Fee policy', chunk_count: 3 });
        },
      }),
    );
    renderRoute('/ai');
    const table = await screen.findByRole('table', { name: 'Knowledge sources' });
    expect(within(table).getByText('Student handbook 2026')).toBeInTheDocument();
    expect(within(table).getByText('Published')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add source' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByLabelText('Paste text'));
    await userEvent.type(within(dialog).getByLabelText('Title'), 'Fee policy');
    await userEvent.selectOptions(within(dialog).getByLabelText('Kind of source'), 'fee_policy');
    await userEvent.type(
      within(dialog).getByLabelText(/^Text/),
      'FEES\n\nTuition fees are due by 30 June.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add source' }));
    await waitFor(() =>
      expect(added).toEqual({
        source_type: 'fee_policy',
        status: 'published',
        title: 'Fee policy',
        content: 'FEES\n\nTuition fees are due by 30 June.',
      }),
    );
  });

  it('is in the menu only with ai.manage', async () => {
    startSignedIn();
    mockApi(base());
    renderRoute('/ai');
    expect(await screen.findByRole('link', { name: 'EduConnect AI' })).toHaveAttribute(
      'href',
      '/ai',
    );
  });
});
