import { STRINGS, type AiFeedback, type AiMessage, type AiSource } from '@educonnect/api-client';
import { errorMessage, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  ConfirmDialog,
  ContentSkeleton,
  PageHeader,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Copy,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';

// The spec's words (S-88, S-90), shared with the phone.
export const AI_TEXT = STRINGS.ai;

const MAX_QUESTION = 1000;
const aiKey = ['ai'] as const;
const conversationsKey = [...aiKey, 'conversations'] as const;
const statusKey = [...aiKey, 'status'] as const;

function Sources({ sources }: { sources: AiSource[] }) {
  if (!sources.length) return null;
  return (
    <div className="mt-2 border-t border-line pt-2">
      <p className="text-xs font-semibold text-ink-muted">Sources</p>
      <ul className="mt-1 flex flex-wrap gap-2">
        {sources.map((source) => (
          <li key={`${source.kind}-${source.title}-${source.link ?? ''}`}>
            {source.link ? (
              <Link to={source.link} className="text-xs text-brand-700 underline">
                {source.title}
              </Link>
            ) : (
              <span className="text-xs text-ink-muted">{source.title} (college document)</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AnswerTools({
  message,
  onFeedback,
}: {
  message: AiMessage;
  onFeedback(value: AiFeedback | null): void;
}) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      toast.success('Answer copied.');
    } catch {
      toast.error('Could not copy. Select the text and copy it instead.');
    }
  };
  const toggle = (value: AiFeedback) => onFeedback(message.feedback === value ? null : value);
  const tool =
    'inline-flex size-8 items-center justify-center rounded-md text-ink-muted hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-600';
  return (
    <div className="mt-1 flex items-center gap-1">
      <button type="button" className={tool} onClick={copy} aria-label="Copy answer">
        <Copy className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        className={tool}
        onClick={() => toggle('helpful')}
        aria-label="Helpful"
        aria-pressed={message.feedback === 'helpful'}
      >
        <ThumbsUp
          className={message.feedback === 'helpful' ? 'size-4 text-success' : 'size-4'}
          aria-hidden
        />
      </button>
      <button
        type="button"
        className={tool}
        onClick={() => toggle('unhelpful')}
        aria-label="Not helpful"
        aria-pressed={message.feedback === 'unhelpful'}
      >
        <ThumbsDown
          className={message.feedback === 'unhelpful' ? 'size-4 text-danger' : 'size-4'}
          aria-hidden
        />
      </button>
    </div>
  );
}

function Bubble({ role, children }: { role: 'user' | 'assistant'; children: React.ReactNode }) {
  return role === 'user' ? (
    <li className="flex justify-end">
      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-600 px-4 py-2 text-sm whitespace-pre-wrap text-white">
        {children}
      </div>
    </li>
  ) : (
    <li className="flex justify-start">
      <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-line bg-surface px-4 py-3 text-sm text-ink">
        {children}
      </div>
    </li>
  );
}

/** EduConnect AI for students (S-82..S-90). */
export function AiPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ question: string; message: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  const status = useQuery({
    queryKey: statusKey,
    queryFn: ({ signal }) => api.ai.status(signal),
  });
  const conversations = useQuery({
    queryKey: conversationsKey,
    queryFn: ({ signal }) => api.ai.conversations(signal),
  });
  const conversation = useQuery({
    queryKey: [...aiKey, 'conversation', activeId],
    queryFn: ({ signal }) => api.ai.conversation(activeId as string, signal),
    enabled: Boolean(activeId),
  });
  const messages = activeId ? (conversation.data?.messages ?? []) : [];

  const send = useMutation({
    mutationFn: (question: string) => api.ai.chat(question, activeId ?? undefined),
    onMutate: (question) => {
      setPending(question);
      setFailed(null);
    },
    onSuccess: (reply) => {
      setPending(null);
      setDraft('');
      queryClient.setQueryData([...aiKey, 'conversation', reply.conversation_id], {
        id: reply.conversation_id,
        title: reply.conversation_title,
        created_at: reply.question.created_at,
        updated_at: reply.message.created_at,
        messages: [
          ...(activeId === reply.conversation_id ? messages : []),
          reply.question,
          reply.message,
        ],
      });
      setActiveId(reply.conversation_id);
      void queryClient.invalidateQueries({ queryKey: conversationsKey });
      void queryClient.invalidateQueries({ queryKey: statusKey });
    },
    onError: (error, question) => {
      setPending(null);
      setFailed({ question, message: errorMessage(error) });
    },
  });

  const feedback = useMutation({
    mutationFn: ({ id, value }: { id: string; value: AiFeedback | null }) =>
      api.ai.feedback(id, value),
    onSuccess: (result) => {
      queryClient.setQueryData(
        [...aiKey, 'conversation', activeId],
        (old: typeof conversation.data) =>
          old && {
            ...old,
            messages: old.messages.map((m) =>
              m.id === result.id ? { ...m, feedback: result.feedback } : m,
            ),
          },
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const clear = useMutation({
    mutationFn: (id: string) => api.ai.deleteConversation(id),
    onSuccess: () => {
      setConfirmClear(false);
      setActiveId(null);
      setFailed(null);
      void queryClient.invalidateQueries({ queryKey: conversationsKey });
      toast.success('Conversation deleted.');
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length, pending]);

  const available = status.data?.available ?? false;
  const ask = (question: string) => {
    const text = question.trim();
    if (!text || send.isPending || !available) return;
    send.mutate(text.slice(0, MAX_QUESTION));
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    ask(draft);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      ask(draft);
    }
  };
  const startNew = () => {
    setActiveId(null);
    setFailed(null);
    setDraft('');
  };

  return (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: AI_TEXT.title }]} />
      <PageHeader
        title={AI_TEXT.title}
        description={AI_TEXT.subtitle}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              leadingIcon={<MessageSquarePlus className="size-4" aria-hidden />}
              onClick={startNew}
            >
              New conversation
            </Button>
            {activeId ? (
              <Button
                variant="secondary"
                leadingIcon={<Trash2 className="size-4" aria-hidden />}
                onClick={() => setConfirmClear(true)}
              >
                Clear conversation
              </Button>
            ) : null}
          </div>
        }
      />

      {status.isLoading ? <ContentSkeleton label="Loading EduConnect AI" /> : null}
      {status.data && !status.data.enabled ? (
        <Alert tone="info" title={AI_TEXT.disabled}>
          Ask your college office if you would like it turned on.
        </Alert>
      ) : null}
      {status.data && status.data.enabled && !status.data.configured ? (
        <Alert tone="warning" title={AI_TEXT.unavailable} />
      ) : null}
      {status.isError ? <Alert tone="danger" title={errorMessage(status.error)} /> : null}

      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <aside aria-label="Your conversations" className="order-2 lg:order-1">
          <h2 className="mb-2 text-sm font-semibold text-ink">Conversation history</h2>
          {conversations.data?.length ? (
            <ul className="flex flex-col gap-1">
              {conversations.data.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveId(item.id);
                      setFailed(null);
                    }}
                    aria-current={item.id === activeId ? 'true' : undefined}
                    className={`w-full rounded-md px-3 py-2 text-left text-sm hover:bg-subtle ${
                      item.id === activeId ? 'bg-brand-50 font-semibold text-brand-800' : 'text-ink'
                    }`}
                  >
                    <span className="line-clamp-2">{item.title}</span>
                    <span className="block text-xs font-normal text-ink-faint">
                      {formatDateTime(item.updated_at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-muted">No conversations yet.</p>
          )}
        </aside>

        <section
          aria-label="Chat"
          className="order-1 flex min-h-[28rem] flex-col rounded-xl border border-line bg-subtle p-3 sm:p-4 lg:order-2"
        >
          <div className="mb-3 flex items-center gap-2">
            <Sparkles className="size-5 text-brand-700" aria-hidden />
            <p className="text-sm font-semibold text-ink">
              {AI_TEXT.title}
              <span className="ml-2 font-normal text-ink-muted">{AI_TEXT.tagline}</span>
            </p>
            {status.data?.available ? (
              <Badge tone="neutral" className="ml-auto">
                {status.data.remaining_today} questions left today
              </Badge>
            ) : null}
          </div>

          <ol className="flex flex-1 flex-col gap-3" aria-live="polite">
            {activeId && conversation.isLoading ? (
              <li>
                <ContentSkeleton label="Loading the conversation" />
              </li>
            ) : null}
            {!activeId ? (
              <Bubble role="assistant">
                <p className="whitespace-pre-wrap">{AI_TEXT.welcome}</p>
              </Bubble>
            ) : null}
            {messages.map((message) =>
              message.role === 'user' ? (
                <Bubble key={message.id} role="user">
                  {message.content}
                </Bubble>
              ) : (
                <Bubble key={message.id} role="assistant">
                  <p className="whitespace-pre-wrap">{message.content}</p>
                  <Sources sources={message.sources} />
                  <AnswerTools
                    message={message}
                    onFeedback={(value) => feedback.mutate({ id: message.id, value })}
                  />
                </Bubble>
              ),
            )}
            {pending ? (
              <>
                <Bubble role="user">{pending}</Bubble>
                <li className="flex items-center gap-2 text-sm text-ink-muted" role="status">
                  <span className="inline-flex gap-1" aria-hidden>
                    <span className="size-2 animate-bounce rounded-full bg-ink-faint" />
                    <span className="size-2 animate-bounce rounded-full bg-ink-faint [animation-delay:150ms]" />
                    <span className="size-2 animate-bounce rounded-full bg-ink-faint [animation-delay:300ms]" />
                  </span>
                  EduConnect AI is typing…
                </li>
              </>
            ) : null}
          </ol>
          <div ref={bottom} />

          {failed ? (
            <div className="mt-3">
              <Alert tone="danger" title={failed.message}>
                <Button
                  size="sm"
                  variant="secondary"
                  className="mt-2"
                  leadingIcon={<RotateCcw className="size-4" aria-hidden />}
                  onClick={() => ask(failed.question)}
                >
                  Retry
                </Button>
              </Alert>
            </div>
          ) : null}

          {!activeId && available ? (
            <div className="mt-4">
              <p className="mb-2 text-xs font-semibold text-ink-muted">Suggested questions</p>
              <ul className="flex flex-wrap gap-2">
                {AI_TEXT.suggestions.map((question) => (
                  <li key={question}>
                    <button
                      type="button"
                      onClick={() => ask(question)}
                      disabled={send.isPending}
                      className="rounded-full border border-brand-200 bg-surface px-3 py-1.5 text-sm text-brand-700 hover:bg-brand-50 disabled:opacity-50"
                    >
                      {question}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <form onSubmit={onSubmit} className="mt-4 flex items-end gap-2">
            <label htmlFor="ai-question" className="sr-only">
              Your question
            </label>
            <textarea
              id="ai-question"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              rows={2}
              maxLength={MAX_QUESTION}
              disabled={!available}
              placeholder={available ? 'Type your question…' : AI_TEXT.unavailable}
              className="min-h-11 flex-1 resize-y rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-60"
            />
            <Button
              type="submit"
              loading={send.isPending}
              disabled={!available || !draft.trim()}
              leadingIcon={<Send className="size-4" aria-hidden />}
            >
              Send
            </Button>
          </form>
          <p className="mt-3 text-xs text-ink-muted">{AI_TEXT.disclaimer}</p>
        </section>
      </div>

      <ConfirmDialog
        open={confirmClear}
        title="Delete this conversation?"
        confirmLabel="Delete"
        tone="danger"
        busy={clear.isPending}
        onConfirm={() => activeId && clear.mutate(activeId)}
        onCancel={() => setConfirmClear(false)}
      >
        The questions and answers are removed for good.
      </ConfirmDialog>
    </>
  );
}
