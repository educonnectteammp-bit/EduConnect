import type { AiChatReply, AiMessage, AiStatus } from '@educonnect/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { emptyInbox } from './test/fixtures';
import {
  fail,
  healthy,
  mockApi,
  ok,
  renderRoute,
  requestsMade,
  startSignedIn,
  users,
} from './test/render';

const status = (overrides: Partial<AiStatus> = {}): AiStatus => ({
  enabled: true,
  configured: true,
  available: true,
  daily_limit: 30,
  used_today: 2,
  remaining_today: 28,
  ...overrides,
});

const message = (overrides: Partial<AiMessage>): AiMessage => ({
  id: 'm-1',
  role: 'assistant',
  content: 'Answer',
  sources: [],
  answer_kind: 'model',
  feedback: null,
  created_at: '2026-12-16T09:00:00Z',
  ...overrides,
});

function reply(question: string, answer: string): AiChatReply {
  return {
    conversation_id: 'c-1',
    conversation_title: question,
    question: message({ id: 'q-1', role: 'user', content: question, answer_kind: null }),
    message: message({
      id: 'a-1',
      content: answer,
      sources: [{ kind: 'guide', title: 'Check attendance', link: '/attendance' }],
    }),
  };
}

function base(overrides: Record<string, Parameters<typeof mockApi>[0][string]> = {}) {
  return {
    ...healthy,
    '/api/v1/me': () => ok(users.student),
    '/api/v1/me/notifications': emptyInbox,
    '/api/v1/student/ai/status': () => ok(status()),
    'GET /api/v1/student/ai/conversations': () => ok([]),
    ...overrides,
  };
}

const first = reply('How can I check my attendance?', '1. Open EduConnect.\n2. Select Attendance.');

describe('EduConnect AI (Phase 12)', () => {
  it('shows the spec texts, asks a suggested question and shows the answer with sources', async () => {
    startSignedIn();
    let sent: unknown = null;
    const spy = mockApi(
      base({
        'POST /api/v1/student/ai/chat': ({ body }) => {
          sent = body;
          return ok(first);
        },
        'GET /api/v1/student/ai/conversations/c-1': () =>
          ok({
            id: 'c-1',
            title: 't',
            created_at: '',
            updated_at: '',
            messages: [first.question, first.message],
          }),
      }),
    );
    renderRoute('/ai');
    expect(await screen.findByRole('heading', { name: 'EduConnect AI' })).toBeInTheDocument();
    expect(
      screen.getByText('Ask me anything about your college and EduConnect.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Hello! I'm your EduConnect AI assistant\./)).toBeInTheDocument();
    expect(
      screen.getByText(
        'EduConnect AI provides assistance based on approved college information. For official decisions or corrections, contact your college office.',
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText('28 questions left today')).toBeInTheDocument();
    for (const question of [
      'How can I check my attendance?',
      'What fees are pending?',
      'Where can I see my results?',
      'What are the latest college notices?',
      'How do I download a receipt?',
      'How can I link my parent account?',
    ]) {
      expect(screen.getByRole('button', { name: question })).toBeInTheDocument();
    }
    await userEvent.click(screen.getByRole('button', { name: 'How can I check my attendance?' }));
    expect(await screen.findByText(/Select Attendance\./)).toBeInTheDocument();
    expect(sent).toEqual({ message: 'How can I check my attendance?' });
    const link = screen.getByRole('link', { name: 'Check attendance' });
    expect(link).toHaveAttribute('href', '/attendance');
    expect(screen.getByRole('button', { name: 'Copy answer' })).toBeInTheDocument();
    expect(requestsMade(spy)).toContain('POST /api/v1/student/ai/chat');
  });

  it('continues the conversation, records feedback and offers retry on failure', async () => {
    startSignedIn();
    let calls = 0;
    const bodies: unknown[] = [];
    let feedback: unknown = null;
    mockApi(
      base({
        'POST /api/v1/student/ai/chat': ({ body }) => {
          bodies.push(body);
          calls += 1;
          if (calls === 2) {
            return fail(
              503,
              'ai_unavailable',
              'EduConnect AI is temporarily unavailable. Please try again later.',
            );
          }
          return ok(reply('What is my attendance?', `Answer ${calls}`));
        },
        'POST /api/v1/student/ai/messages/a-1/feedback': ({ body }) => {
          feedback = body;
          return ok({ id: 'a-1', feedback: 'helpful' });
        },
      }),
    );
    renderRoute('/ai');
    const box = await screen.findByLabelText('Your question');
    await waitFor(() => expect(box).toBeEnabled());
    await userEvent.type(box, 'What is my attendance?{Enter}');
    expect(await screen.findByText('Answer 1')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Helpful' }));
    await waitFor(() => expect(feedback).toEqual({ feedback: 'helpful' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Helpful' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );

    await userEvent.type(screen.getByLabelText('Your question'), 'And my fees?{Enter}');
    expect(
      await screen.findByText('EduConnect AI is temporarily unavailable. Please try again later.'),
    ).toBeInTheDocument();
    expect(bodies[1]).toEqual({ message: 'And my fees?', conversation_id: 'c-1' });
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Answer 3')).toBeInTheDocument();
    expect(bodies[2]).toEqual({ message: 'And my fees?', conversation_id: 'c-1' });
  });

  it('opens and clears a past conversation', async () => {
    startSignedIn();
    let deleted = false;
    mockApi(
      base({
        'GET /api/v1/student/ai/conversations': () =>
          ok(
            deleted
              ? []
              : [
                  {
                    id: 'c-9',
                    title: 'When is the next exam?',
                    created_at: '2026-12-15T09:00:00Z',
                    updated_at: '2026-12-15T09:01:00Z',
                    message_count: 2,
                  },
                ],
          ),
        'GET /api/v1/student/ai/conversations/c-9': () =>
          ok({
            id: 'c-9',
            title: 'When is the next exam?',
            created_at: '2026-12-15T09:00:00Z',
            updated_at: '2026-12-15T09:01:00Z',
            messages: [
              message({
                id: 'q',
                role: 'user',
                content: 'When is the next exam?',
                answer_kind: null,
              }),
              message({
                id: 'a',
                content:
                  "I couldn't find this information in the approved college resources. Please contact your college office.",
                answer_kind: 'not_found',
              }),
            ],
          }),
        'DELETE /api/v1/student/ai/conversations/c-9': () => {
          deleted = true;
          return ok({ deleted: true });
        },
      }),
    );
    renderRoute('/ai');
    const history = await screen.findByRole('complementary', { name: 'Your conversations' });
    await userEvent.click(
      await within(history).findByRole('button', { name: /When is the next exam\?/ }),
    );
    expect(await screen.findByText(/I couldn't find this information/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear conversation' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleted).toBe(true));
    expect(
      await screen.findByText(/Hello! I'm your EduConnect AI assistant\./),
    ).toBeInTheDocument();
  });

  it('says when the college has not turned it on', async () => {
    startSignedIn();
    mockApi(
      base({ '/api/v1/student/ai/status': () => ok(status({ enabled: false, available: false })) }),
    );
    renderRoute('/ai');
    expect(
      await screen.findByText('EduConnect AI is not turned on for your college.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Your question')).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: 'What fees are pending?' }),
    ).not.toBeInTheDocument();
  });

  it('is in the menu for students', async () => {
    startSignedIn();
    mockApi(base());
    renderRoute('/ai');
    // In the sidebar (desktop) and under More (phones).
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    const links = screen.getAllByRole('link', { name: 'EduConnect AI' });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute('href', '/ai');
  });
});
