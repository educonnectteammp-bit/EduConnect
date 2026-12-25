import { STRINGS, type AiFeedback, type AiMessage, type AiSource } from '@educonnect/api-client';
import { errorMessage, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  ContentSkeleton,
  cx,
  fieldStyles,
  IconTile,
  useToast,
  ErrorState,
  SkeletonText,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Copy,
  FileText,
  History,
  Link2,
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
import { PortalHeader } from '../components/PortalHeader';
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
    <div className="mt-3 border-t border-line/70 pt-3">
      <p className="text-xs font-semibold text-ink-muted">Sources</p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {sources.map((source) => (
          <li key={`${source.kind}-${source.title}-${source.link ?? ''}`} className="max-w-full">
            {source.link ? (
              <Link
                to={source.link}
                className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 hover:underline pointer-coarse:min-h-11"
              >
                <Link2 className="size-3.5 shrink-0" aria-hidden />
                {source.title}
              </Link>
            ) : (
              <span className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full bg-subtle px-3 py-1 text-xs text-ink-muted">
                <FileText className="size-3.5 shrink-0" aria-hidden />
                {source.title} (college document)
              </span>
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
    'inline-flex size-9 items-center justify-center rounded-control text-ink-muted transition-colors hover:bg-subtle hover:text-ink aria-pressed:bg-subtle pointer-coarse:size-11';
  return (
    <div className="mt-2 -ml-2 flex items-center gap-1">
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

function Bubble({
  role,
  className,
  children,
}: {
  role: 'user' | 'assistant';
  className?: string;
  children: React.ReactNode;
}) {
  return role === 'user' ? (
    <li className={cx('flex justify-end', className)}>
      <div className="max-w-[85%] rounded-card rounded-br-md bg-brand-solid px-4 py-3 text-sm leading-6 break-words whitespace-pre-wrap text-white sm:max-w-[75%]">
        <span className="sr-only">You asked: </span>
        {children}
      </div>
    </li>
  ) : (
    <li className={cx('flex items-start gap-3', className)}>
      <IconTile icon={Sparkles} className="max-sm:hidden" />
      <div className="max-w-[92%] min-w-0 rounded-card rounded-tl-md border border-line/70 bg-surface px-4 py-3 text-sm leading-6 break-words text-ink shadow-card sm:max-w-[80%]">
        <span className="sr-only">EduConnect AI answered: </span>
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
    // An empty chat stays where it is; a new message or answer is brought into view.
    if (messages.length || pending) bottom.current?.scrollIntoView?.({ block: 'nearest' });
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
      <PortalHeader
        crumbs={[{ label: AI_TEXT.title }]}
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

      <div className="mb-4 space-y-3 empty:hidden">
        {status.isLoading ? <ContentSkeleton label="Loading EduConnect AI" /> : null}
        {status.data && !status.data.enabled ? (
          <Alert tone="info" title={AI_TEXT.disabled}>
            Ask your college office if you would like it turned on.
          </Alert>
        ) : null}
        {status.data && status.data.enabled && !status.data.configured ? (
          <Alert tone="warning" title={AI_TEXT.unavailable} />
        ) : null}
        {status.isError ? (
          <ErrorState
            title="EduConnect AI could not be loaded"
            message={errorMessage(status.error)}
            onRetry={() => void status.refetch()}
          />
        ) : null}
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[17rem_minmax(0,1fr)]">
        <aside aria-label="Your conversations" className="order-2 min-w-0 xl:order-1">
          <Card>
            <CardHeader title="Conversation history" icon={History} tone="info" />
            {conversations.data?.length ? (
              <ul className="flex flex-col gap-1 px-3 pb-4 xl:max-h-[28rem] xl:overflow-y-auto">
                {conversations.data.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveId(item.id);
                        setFailed(null);
                      }}
                      aria-current={item.id === activeId ? 'true' : undefined}
                      className={cx(
                        'w-full rounded-control px-3 py-2.5 text-left text-sm transition-colors',
                        item.id === activeId
                          ? 'bg-brand-50 font-semibold text-brand-800'
                          : 'text-ink hover:bg-subtle',
                      )}
                    >
                      <span className="line-clamp-2 break-words">{item.title}</span>
                      <span className="mt-0.5 block text-xs font-normal text-ink-muted">
                        {formatDateTime(item.updated_at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="px-5 pb-5 text-sm text-ink-muted">
                {conversations.isError ? (
                  <ErrorState
                    compact
                    message="Your conversations could not be loaded."
                    onRetry={() => void conversations.refetch()}
                  />
                ) : conversations.isLoading ? (
                  <div role="status" aria-label="Loading your conversations">
                    <SkeletonText lines={3} />
                  </div>
                ) : (
                  'No conversations yet.'
                )}
              </div>
            )}
          </Card>
        </aside>

        <section
          aria-label="Chat"
          className="order-1 flex min-h-[30rem] min-w-0 flex-col overflow-hidden rounded-card border border-line/70 bg-surface shadow-card lg:h-[calc(100dvh-15rem)] lg:min-h-[36rem] xl:order-2"
        >
          <div className="flex flex-wrap items-center gap-3 border-b border-line/70 bg-linear-120 from-brand-50 via-surface to-accent-soft px-4 py-3.5 sm:px-5">
            <IconTile icon={Sparkles} className="fresh:glow" />
            <p className="min-w-0 flex-1 basis-40">
              <span className="block text-[0.9375rem] font-semibold text-ink">{AI_TEXT.title}</span>
              <span className="block text-xs text-ink-muted">{AI_TEXT.tagline}</span>
            </p>
            {status.data?.available ? (
              <Badge tone="info">{status.data.remaining_today} questions left today</Badge>
            ) : null}
          </div>

          <div
            className="flex-1 bg-canvas/60 p-4 sm:p-5 lg:overflow-y-auto"
            tabIndex={0}
            role="group"
            aria-label="Messages"
          >
            <ol className="flex flex-col gap-4" aria-live="polite">
              {activeId && conversation.isLoading ? (
                <li>
                  <ContentSkeleton label="Loading the conversation" />
                </li>
              ) : null}
              {!activeId ? (
                <Bubble role="assistant" className="fresh:animate-enter">
                  <p className="whitespace-pre-wrap">{AI_TEXT.welcome}</p>
                </Bubble>
              ) : null}
              {messages.map((message) =>
                message.role === 'user' ? (
                  <Bubble key={message.id} role="user">
                    {message.content}
                  </Bubble>
                ) : (
                  <Bubble
                    key={message.id}
                    role="assistant"
                    // Only the answer that has just come, not a conversation opened again.
                    className={message.id === send.data?.message.id ? 'animate-rise' : undefined}
                  >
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
                  <Bubble role="user" className="animate-rise">
                    {pending}
                  </Bubble>
                  <li
                    className="flex animate-fade items-center gap-3 text-sm text-ink-muted"
                    role="status"
                  >
                    <IconTile icon={Sparkles} className="max-sm:hidden" />
                    <span className="inline-flex items-center gap-3 rounded-card rounded-tl-md border border-line/70 bg-surface px-4 py-3 shadow-card">
                      <span className="inline-flex gap-1" aria-hidden>
                        <span className="size-2 animate-bounce rounded-full bg-brand-500" />
                        <span className="size-2 animate-bounce rounded-full bg-brand-500 [animation-delay:150ms]" />
                        <span className="size-2 animate-bounce rounded-full bg-brand-500 [animation-delay:300ms]" />
                      </span>
                      EduConnect AI is typing…
                    </span>
                  </li>
                </>
              ) : null}
            </ol>
            {!activeId && available ? (
              <div className="mt-6 sm:pl-13">
                <p className="mb-2.5 text-xs font-semibold text-ink-muted fresh:animate-enter">
                  Suggested questions
                </p>
                <ul className="flex flex-wrap gap-2 [--after:2] [--motion-step:40ms] fresh:stagger">
                  {AI_TEXT.suggestions.map((question) => (
                    <li key={question}>
                      <button
                        type="button"
                        onClick={() => ask(question)}
                        disabled={send.isPending}
                        className="min-h-10 rounded-full border border-brand-200 bg-surface px-4 py-2 text-left text-sm font-medium text-brand-700 transition-colors hover:bg-brand-50 disabled:opacity-50 pointer-coarse:min-h-11"
                      >
                        {question}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {failed ? (
              <div className="mt-4 animate-rise">
                <Alert
                  tone="danger"
                  title={failed.message}
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      leadingIcon={<RotateCcw className="size-4" aria-hidden />}
                      onClick={() => ask(failed.question)}
                    >
                      Retry
                    </Button>
                  }
                >
                  Your question was not answered.
                </Alert>
              </div>
            ) : null}
            <div ref={bottom} className="scroll-mb-8 lg:scroll-mb-4" />
          </div>

          <div className="border-t border-line/70 p-4 sm:px-5">
            <form onSubmit={onSubmit} className="flex items-end gap-2 sm:gap-3">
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
                placeholder={available ? 'Type your question…' : 'Not available now'}
                className={fieldStyles({
                  invalid: false,
                  className: 'min-h-13 min-w-0 flex-1 resize-none px-4 py-2.5',
                })}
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
          </div>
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
