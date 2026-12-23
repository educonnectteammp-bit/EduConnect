import {
  ApiClientError,
  type PortalQuery,
  type QueryCategory,
  type QueryStatus,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  DownloadButton,
  errorMessage,
  fileSize,
  formatDateTime,
  linkedStudentsQueryKey,
  FILE_ACCEPT,
} from '@educonnect/screens';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  ContentSkeleton,
  cx,
  EmptyState,
  IconTile,
  PanelEmpty,
  SelectField,
  TextAreaField,
  TextField,
  type Tone,
  useToast,
  FileField,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CircleHelp,
  FileText,
  MessageSquare,
  MessagesSquare,
  PencilLine,
  Plus,
  Send,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { LoadError, PortalHeader } from '../components/PortalHeader';
import { RowLink } from '../components/RowLink';
import { api } from '../lib/api';

const queriesKey = ['portal', 'queries'] as const;

// The spec's words (S-54, A-204).
const QUERY_STATUS: Record<QueryStatus, { label: string; tone: Tone }> = {
  open: { label: 'Submitted', tone: 'info' },
  in_progress: { label: 'In progress', tone: 'warning' },
  resolved: { label: 'Answered', tone: 'success' },
  closed: { label: 'Closed', tone: 'neutral' },
};

/** Own queries, newest open ones first. */
export function QueriesPage() {
  const list = useQuery({
    queryKey: queriesKey,
    queryFn: ({ signal }) => api.portal.queries.list(signal),
  });
  return (
    <>
      <PortalHeader
        crumbs={[{ label: 'Questions' }]}
        title="Questions and feedback"
        description="Ask the college office anything, or send a suggestion or complaint. The office answers here."
        actions={
          <Link to="/queries/new" className={buttonStyles()}>
            <Plus className="size-4" aria-hidden />
            Ask a question
          </Link>
        }
      />
      {list.isPending ? (
        <ContentSkeleton label="Loading your questions" />
      ) : list.isError ? (
        <LoadError
          title="We couldn't load your questions"
          error={list.error}
          retry={() => void list.refetch()}
        />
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
          <CardHeader title="Your questions" icon={MessagesSquare} />
          <ul className="divide-y divide-line/70 pb-2">
            {list.data.queries.map((q) => (
              <RowLink
                key={q.id}
                to={`/queries/${q.id}`}
                leading={<IconTile icon={CircleHelp} tone={QUERY_STATUS[q.status].tone} />}
                title={q.subject}
                badges={
                  <Badge tone={QUERY_STATUS[q.status].tone} dot>
                    {QUERY_STATUS[q.status].label}
                  </Badge>
                }
                detail={
                  <>
                    {q.category_label}
                    {q.student_name ? ` · about ${q.student_name}` : ''} · sent{' '}
                    {formatDateTime(q.created_at)}
                  </>
                }
              />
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
    queryKey: linkedStudentsQueryKey,
    queryFn: ({ signal }) => api.portal.students(signal),
    enabled: user?.role === 'PARENT',
  });
  const [category, setCategory] = useState<QueryCategory | ''>('');
  const [studentId, setStudentId] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: async () => {
      const q = await api.portal.queries.create({
        category: category as QueryCategory,
        subject,
        message,
        student_id: user?.role === 'PARENT' ? studentId || null : undefined,
      });
      if (!file) return { q, fileProblem: null };
      try {
        await api.portal.queries.attach(q.id, file);
        return { q, fileProblem: null };
      } catch (e) {
        return { q, fileProblem: errorMessage(e) };
      }
    },
    onSuccess: ({ q, fileProblem }) => {
      void client.invalidateQueries({ queryKey: queriesKey });
      if (fileProblem) {
        toast.error('Question sent, but the file was not added', fileProblem);
      } else {
        toast.success('Question sent', 'The college office will reply here.');
      }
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
      <PortalHeader
        crumbs={[{ label: 'Questions', to: '/queries' }, { label: 'Ask a question' }]}
        title="Ask a question"
        description="The college office answers here, and you get a message in your inbox."
      />
      <Card className="max-w-3xl">
        <CardHeader title="Your question to the office" icon={PencilLine} />
        <CardBody>
          <form onSubmit={onSubmit} className="space-y-5" noValidate>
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
                  { value: '', label: 'A general question' },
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
            <FilePicker
              id="query-file"
              label="Attach a file (optional)"
              file={file}
              error={fileError}
              onChange={(f, problem) => {
                setFile(f);
                setFileError(problem);
              }}
            />
            <div className="flex flex-wrap gap-3">
              <Button
                type="submit"
                disabled={send.isPending || Boolean(fileError)}
                leadingIcon={<Send className="size-4" aria-hidden />}
              >
                {send.isPending ? 'Sending…' : 'Send question'}
              </Button>
              <Link to="/queries" className={buttonStyles({ variant: 'ghost' })}>
                Cancel
              </Link>
            </div>
          </form>
        </CardBody>
      </Card>
    </>
  );
}

const TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const MAX_MB = 10; // the server applies the college's own limit

/** One PDF, JPG or PNG file, checked before it is sent. */
function FilePicker({
  id,
  label,
  file,
  error,
  onChange,
}: {
  id: string;
  label: string;
  file: File | null;
  error: string | null;
  onChange(file: File | null, problem: string | null): void;
}) {
  return (
    <FileField
      accept={FILE_ACCEPT}
      id={id}
      label={label}
      hint={file ? `${file.name} · ${fileSize(file.size)}` : 'PDF, JPG or PNG.'}
      error={error}
      onChange={(f) => {
        if (!f) return onChange(null, null);
        if (f.size === 0) return onChange(null, 'The file is empty.');
        if (f.size > MAX_MB * 1024 * 1024)
          return onChange(null, `The file is larger than ${MAX_MB} MB.`);
        if (f.type && !TYPES.includes(f.type))
          return onChange(null, 'Choose a PDF, JPG or PNG file.');
        onChange(f, null);
      }}
    />
  );
}

function Detail({ q }: { q: PortalQuery }) {
  const client = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const history = q.history ?? [];
  // Older answers (before Phase 10) have no history: fall back to the latest reply.
  const replies: {
    id: string;
    kind: 'reply' | 'follow_up';
    body: string | null;
    actor_name: string | null;
    created_at: string;
  }[] = history.some((e) => e.kind === 'reply' || e.kind === 'follow_up')
    ? history
        .filter((e) => e.kind === 'reply' || e.kind === 'follow_up')
        .map((e) => ({ ...e, kind: e.kind as 'reply' | 'follow_up' }))
    : q.response && q.responded_at
      ? [
          {
            id: 'latest',
            kind: 'reply',
            body: q.response,
            actor_name: q.responded_by_name,
            created_at: q.responded_at,
          },
        ]
      : [];
  const hasReply = replies.some((r) => r.kind === 'reply');
  const [more, setMore] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const update = (updated: PortalQuery) => {
    client.setQueryData([...queriesKey, q.id], updated);
    void client.invalidateQueries({ queryKey: queriesKey });
  };
  const followUp = useMutation({
    mutationFn: () => api.portal.queries.followUp(q.id, more),
    onSuccess: (updated) => {
      update(updated);
      setMore('');
      toast.success('Message sent', 'The college office will see it with your question.');
    },
  });
  const attach = useMutation({
    mutationFn: () => api.portal.queries.attach(q.id, file as File),
    onSuccess: (updated) => {
      update(updated);
      setFile(null);
      setPickerKey((k) => k + 1);
      toast.success('File added');
    },
    onError: (e) => setFileError(errorMessage(e)),
  });
  const moreError =
    followUp.error instanceof ApiClientError && followUp.error.fieldErrors.message?.[0]
      ? followUp.error.fieldErrors.message[0]
      : followUp.error
        ? errorMessage(followUp.error)
        : undefined;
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
      <PortalHeader
        crumbs={[{ label: 'Questions', to: '/queries' }, { label: q.subject }]}
        hero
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
      <div className="max-w-3xl space-y-4">
        <Card>
          <CardHeader title="Your question" icon={CircleHelp} />
          <CardBody>
            <p className="text-[0.9375rem] leading-7 whitespace-pre-line text-ink">{q.message}</p>
            {q.attachments?.length ? (
              <ul className="mt-4 space-y-2" aria-label="Your files">
                {q.attachments.map((a) => (
                  <li
                    key={a.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-tile bg-subtle/60 px-4 py-2.5 text-sm"
                  >
                    <FileText className="size-4 shrink-0 text-ink-muted" aria-hidden />
                    <span className="min-w-0 break-words text-ink">{a.original_name}</span>
                    <span className="text-xs text-ink-muted">{fileSize(a.size_bytes)}</span>
                    <DownloadButton
                      label="Open"
                      fileName={a.original_name}
                      fetchFile={() => api.portal.queries.attachmentFile(a.id)}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
            {q.can_attach ? (
              <form
                className="mt-5 flex flex-wrap items-start justify-between gap-3 border-t border-line/70 pt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (file) attach.mutate();
                }}
              >
                <FilePicker
                  key={pickerKey}
                  id="query-add-file"
                  label="Add a file"
                  file={file}
                  error={fileError}
                  onChange={(f, problem) => {
                    setFile(f);
                    setFileError(problem);
                  }}
                />
                <Button
                  type="submit"
                  variant="secondary"
                  className="sm:mt-6.5"
                  loading={attach.isPending}
                  disabled={!file}
                >
                  Upload
                </Button>
              </form>
            ) : null}
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title={hasReply ? 'Conversation' : 'Reply from the college'}
            icon={MessagesSquare}
            tone="success"
          />
          {!hasReply ? (
            <PanelEmpty>
              No reply yet. You will see a message in your inbox when the college answers.
            </PanelEmpty>
          ) : null}
          {replies.length || changes.length ? (
            <CardBody>
              {replies.length ? (
                <ol className="space-y-4" aria-label="Replies">
                  {replies.map((r) => {
                    const mine = r.kind === 'follow_up';
                    return (
                      <li key={r.id} className={cx('flex gap-3', mine && 'flex-row-reverse')}>
                        <Avatar
                          name={r.actor_name ?? (mine ? 'You' : 'College office')}
                          size="sm"
                        />
                        <div
                          className={cx(
                            'max-w-[85%] min-w-0 rounded-card px-4 py-3',
                            mine ? 'rounded-tr-md bg-brand-50' : 'rounded-tl-md bg-subtle',
                          )}
                        >
                          <p className="text-xs text-ink-muted">
                            {mine
                              ? `You wrote (${r.actor_name ?? 'you'})`
                              : (r.actor_name ?? 'College office')}{' '}
                            · {formatDateTime(r.created_at)}
                          </p>
                          <p className="mt-1 text-sm leading-6 break-words whitespace-pre-line text-ink">
                            {r.body}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : null}
              {changes.length ? (
                <ul className="mt-5 space-y-1 border-t border-line/70 pt-4 text-xs text-ink-muted first:mt-0 first:border-t-0 first:pt-0">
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
          ) : null}
        </Card>
        {(q.can_follow_up ?? q.status !== 'closed') ? (
          <Card>
            <CardHeader
              title="Write again"
              icon={PencilLine}
              tone="accent"
              description={
                q.status === 'resolved'
                  ? 'Not answered fully? Your message sends the question back to the office.'
                  : 'Add details or ask about the answer.'
              }
            />
            <CardBody>
              <form
                className="space-y-3"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  followUp.mutate();
                }}
              >
                <TextAreaField
                  label="Your message"
                  value={more}
                  rows={3}
                  maxLength={5000}
                  onChange={(e) => setMore(e.target.value)}
                  error={moreError}
                />
                <Button
                  type="submit"
                  loading={followUp.isPending}
                  disabled={!more.trim()}
                  leadingIcon={<Send className="size-4" aria-hidden />}
                >
                  Send message
                </Button>
              </form>
            </CardBody>
          </Card>
        ) : null}
        {q.status !== 'closed' ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={() => setConfirm(true)}>
              {q.response ? 'My question is answered' : 'Withdraw my question'}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-ink-muted">
            This question is closed.{' '}
            <Link to="/queries/new" className="font-medium text-brand-700 hover:underline">
              Ask a new question
            </Link>
          </p>
        )}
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
      {query.isSuccess ? null : (
        <PortalHeader
          crumbs={[{ label: 'Questions', to: '/queries' }, { label: 'Question' }]}
          title="Question"
        />
      )}
      {query.isPending ? (
        <ContentSkeleton label="Loading the question" />
      ) : query.isError ? (
        query.error instanceof ApiClientError && query.error.status === 404 ? (
          <Card>
            <EmptyState
              icon={<CircleHelp className="size-5" aria-hidden />}
              title="Question not found"
              description="It may belong to another account."
            />
          </Card>
        ) : (
          <LoadError
            title="We couldn't load the question"
            error={query.error}
            retry={() => void query.refetch()}
          />
        )
      ) : (
        <Detail q={query.data} />
      )}
    </>
  );
}
