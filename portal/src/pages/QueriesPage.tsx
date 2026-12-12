import {
  ApiClientError,
  type PortalQuery,
  type QueryCategory,
  type QueryStatus,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { errorMessage, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  ContentSkeleton,
  EmptyState,
  PageHeader,
  SelectField,
  TextAreaField,
  TextField,
  type Tone,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, MessageSquare } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../lib/api';

const queriesKey = ['portal', 'queries'] as const;

const QUERY_STATUS: Record<QueryStatus, { label: string; tone: Tone }> = {
  open: { label: 'Sent', tone: 'info' },
  in_progress: { label: 'Being looked at', tone: 'warning' },
  resolved: { label: 'Answered', tone: 'success' },
  closed: { label: 'Closed', tone: 'neutral' },
};

function Loading({ label }: { label: string }) {
  return <ContentSkeleton label={label} />;
}

/** Own queries, newest open ones first. */
export function QueriesPage() {
  const list = useQuery({
    queryKey: queriesKey,
    queryFn: ({ signal }) => api.portal.queries.list(signal),
  });
  return (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Questions' }]} />
      <PageHeader
        title="Questions and feedback"
        description="Ask the college office anything, or send a suggestion or complaint. The office answers here."
        actions={
          <Link
            to="/queries/new"
            className="inline-flex h-10 items-center rounded-control bg-primary px-4 text-sm font-medium text-on-primary hover:bg-primary-hover"
          >
            Ask a question
          </Link>
        }
      />
      {list.isPending ? (
        <Loading label="Loading your questions" />
      ) : list.isError ? (
        <Alert
          tone="danger"
          title="We couldn't load your questions"
          action={
            <Button variant="secondary" size="sm" onClick={() => void list.refetch()}>
              Try again
            </Button>
          }
        >
          {errorMessage(list.error)}
        </Alert>
      ) : list.data.queries.length === 0 ? (
        <Card>
          <EmptyState
            icon={<MessageSquare className="size-5" aria-hidden />}
            title="No questions yet"
            description="Questions you send to the college appear here with their answers."
          />
        </Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {list.data.queries.map((q) => (
              <li key={q.id}>
                <Link
                  to={`/queries/${q.id}`}
                  className="flex items-center gap-3 px-5 py-4 hover:bg-subtle"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink">{q.subject}</span>
                      <Badge tone={QUERY_STATUS[q.status].tone} dot>
                        {QUERY_STATUS[q.status].label}
                      </Badge>
                    </p>
                    <p className="mt-1 text-xs text-ink-muted">
                      {q.category_label}
                      {q.student_name ? ` · about ${q.student_name}` : ''} · sent{' '}
                      {formatDateTime(q.created_at)}
                    </p>
                  </div>
                  <ChevronRight className="size-5 text-ink-faint" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

/** Ask a question. A parent may choose one of their linked children. */
export function NewQueryPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const options = useQuery({
    queryKey: queriesKey,
    queryFn: ({ signal }) => api.portal.queries.list(signal),
  });
  const students = useQuery({
    queryKey: ['portal', 'students'],
    queryFn: ({ signal }) => api.portal.students(signal),
    enabled: user?.role === 'PARENT',
  });
  const [category, setCategory] = useState<QueryCategory | ''>('');
  const [studentId, setStudentId] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const send = useMutation({
    mutationFn: () =>
      api.portal.queries.create({
        category: category as QueryCategory,
        subject,
        message,
        student_id: user?.role === 'PARENT' ? studentId || null : undefined,
      }),
    onSuccess: (q) => {
      void client.invalidateQueries({ queryKey: queriesKey });
      toast.success('Question sent', 'The college office will reply here.');
      void navigate(`/queries/${q.id}`, { replace: true });
    },
  });
  const fieldErrors =
    send.error instanceof ApiClientError && send.error.details
      ? (send.error.details as Record<string, string[]>)
      : {};

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    send.mutate();
  }

  return (
    <>
      <Breadcrumbs
        items={[
          { label: 'Home', to: '/' },
          { label: 'Questions', to: '/queries' },
          { label: 'Ask a question' },
        ]}
      />
      <PageHeader title="Ask a question" />
      <Card className="max-w-2xl">
        <CardBody>
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            {send.isError && !Object.keys(fieldErrors).length ? (
              <Alert tone="danger">{errorMessage(send.error)}</Alert>
            ) : null}
            <SelectField
              label="Topic"
              placeholder="Choose a topic"
              value={category}
              onChange={(e) => setCategory(e.target.value as QueryCategory)}
              options={(options.data?.categories ?? []).map((c) => ({
                value: c.value,
                label: c.label,
              }))}
              error={fieldErrors.category}
              required
            />
            {user?.role === 'PARENT' ? (
              <SelectField
                label="About"
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                options={[
                  { value: '', label: 'A general question (no particular student)' },
                  ...(students.data ?? []).map((s) => ({ value: s.id, label: s.full_name })),
                ]}
                error={fieldErrors.student_id}
              />
            ) : null}
            <TextField
              label="Subject"
              value={subject}
              maxLength={200}
              onChange={(e) => setSubject(e.target.value)}
              error={fieldErrors.subject}
              required
            />
            <TextAreaField
              label="Your question"
              value={message}
              rows={6}
              maxLength={5000}
              onChange={(e) => setMessage(e.target.value)}
              hint="Do not include passwords or bank details."
              error={fieldErrors.message}
              required
            />
            <div className="flex gap-3">
              <Button type="submit" disabled={send.isPending}>
                {send.isPending ? 'Sending…' : 'Send question'}
              </Button>
              <Link
                to="/queries"
                className="inline-flex h-10 items-center rounded-control px-3 text-sm font-medium text-ink-muted hover:bg-subtle"
              >
                Cancel
              </Link>
            </div>
          </form>
        </CardBody>
      </Card>
    </>
  );
}

function Detail({ q }: { q: PortalQuery }) {
  const client = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const history = q.history ?? [];
  // Older answers (before Phase 10) have no history: fall back to the latest reply.
  const replies = history.some((e) => e.kind === 'reply')
    ? history.filter((e) => e.kind === 'reply')
    : q.response && q.responded_at
      ? [
          {
            id: 'latest',
            body: q.response,
            actor_name: q.responded_by_name,
            created_at: q.responded_at,
          },
        ]
      : [];
  const changes = history.filter((e) => ['status', 'closed', 'reopened'].includes(e.kind));
  const close = useMutation({
    mutationFn: () => api.portal.queries.close(q.id),
    onSuccess: (updated) => {
      client.setQueryData([...queriesKey, q.id], updated);
      void client.invalidateQueries({ queryKey: queriesKey });
      setConfirm(false);
      toast.success('Question closed');
    },
    onError: (e) => toast.error('Could not close the question', errorMessage(e)),
  });
  return (
    <>
      <PageHeader
        title={q.subject}
        description={
          <>
            {q.category_label}
            {q.student_name ? ` · about ${q.student_name}` : ''} · sent{' '}
            {formatDateTime(q.created_at)}
          </>
        }
        actions={
          <Badge tone={QUERY_STATUS[q.status].tone} dot>
            {QUERY_STATUS[q.status].label}
          </Badge>
        }
      />
      <div className="max-w-2xl space-y-4">
        <Card>
          <CardHeader title="Your question" />
          <CardBody>
            <p className="text-sm whitespace-pre-line text-ink">{q.message}</p>
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title={replies.length > 1 ? 'Replies from the college' : 'Reply from the college'}
          />
          <CardBody>
            {replies.length ? (
              <ol className="space-y-4" aria-label="Replies">
                {replies.map((r) => (
                  <li key={r.id} className="border-l-2 border-line pl-3">
                    <p className="text-xs text-ink-muted">
                      {r.actor_name ?? 'College office'} · {formatDateTime(r.created_at)}
                    </p>
                    <p className="mt-1 text-sm whitespace-pre-line text-ink">{r.body}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-ink-muted">
                No reply yet. You will see a message in your inbox when the college answers.
              </p>
            )}
            {changes.length ? (
              <ul className="mt-4 space-y-1 border-t border-line pt-3 text-xs text-ink-muted">
                {changes.map((c) => (
                  <li key={c.id}>
                    {c.kind === 'closed'
                      ? 'Closed'
                      : c.kind === 'reopened'
                        ? 'Reopened'
                        : `Now: ${QUERY_STATUS[c.to_status ?? q.status].label}`}{' '}
                    · {formatDateTime(c.created_at)}
                  </li>
                ))}
              </ul>
            ) : null}
          </CardBody>
        </Card>
        {q.status !== 'closed' ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={() => setConfirm(true)}>
              {q.response ? 'My question is answered' : 'Withdraw my question'}
            </Button>
            <p className="text-xs text-ink-muted">
              Need to add something? Ask a new question and mention this one.
            </p>
          </div>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirm}
        title="Close this question?"
        confirmLabel="Close question"
        tone="primary"
        busy={close.isPending}
        onConfirm={() => close.mutate()}
        onCancel={() => setConfirm(false)}
      >
        The college office will see that you no longer need an answer.
      </ConfirmDialog>
    </>
  );
}

export function QueryDetailPage() {
  const { queryId = '' } = useParams();
  const query = useQuery({
    queryKey: [...queriesKey, queryId],
    queryFn: ({ signal }) => api.portal.queries.get(queryId, signal),
  });
  return (
    <>
      <Breadcrumbs
        items={[
          { label: 'Home', to: '/' },
          { label: 'Questions', to: '/queries' },
          { label: query.data?.subject ?? 'Question' },
        ]}
      />
      {query.isPending ? (
        <Loading label="Loading the question" />
      ) : query.isError ? (
        query.error instanceof ApiClientError && query.error.status === 404 ? (
          <Card>
            <EmptyState
              title="Question not found"
              description="It may belong to another account."
            />
          </Card>
        ) : (
          <Alert tone="danger" title="We couldn't load the question">
            {errorMessage(query.error)}
          </Alert>
        )
      ) : (
        <Detail q={query.data} />
      )}
    </>
  );
}
