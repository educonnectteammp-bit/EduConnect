import {
  ApiClientError,
  type QueryCategory,
  type QueryEvent,
  type QueryStatus,
  type StaffQueryQuery,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  DownloadButton,
  fileSize,
  formatDateTime,
  roleLabel,
  titleCase,
} from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  DescriptionList,
  EmptyState,
  Pagination,
  SelectField,
  Table,
  Td,
  TextAreaField,
  TextField,
  Th,
  Tr,
  useToast,
  type Tone,
  StatGrid,
  StatCard,
  FilterBar,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CircleCheck,
  MessageSquare,
  Clock,
  UserX,
  MessageCircleQuestion,
  Mail,
  History,
  Reply,
  StickyNote,
  UserRound,
  UserCheck,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { AdminHeader, QueryBlock, PersonCell, ListToolbar } from '../../components/ListParts';
import { problemText } from '../../lib/admin';

const STATUS: Record<QueryStatus, { label: string; tone: Tone }> = {
  open: { label: 'New', tone: 'info' },
  in_progress: { label: 'In progress', tone: 'warning' },
  resolved: { label: 'Answered', tone: 'success' },
  closed: { label: 'Closed', tone: 'neutral' },
};
const keys = {
  all: ['staff-queries'] as const,
  list: (q: StaffQueryQuery) => ['staff-queries', 'list', q] as const,
  one: (id: string) => ['staff-queries', 'one', id] as const,
  options: ['staff-queries', 'options'] as const,
  contacts: (status: string) => ['contact-requests', status] as const,
};

/** Administrators: the college's queue. Teachers: queries assigned to them. */
export function QueriesPage() {
  const { api, hasRole } = useAuth();
  const admin = hasRole('SUPER_ADMIN', 'COLLEGE_ADMIN');
  const [status, setStatus] = useState<StaffQueryQuery['status'] | ''>('active');
  const [assigned, setAssigned] = useState<StaffQueryQuery['assigned'] | ''>('');
  const [category, setCategory] = useState<QueryCategory | ''>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const filters: StaffQueryQuery = {
    status: status || undefined,
    assigned: admin ? assigned || undefined : undefined,
    category: category || undefined,
    q: q || undefined,
    page,
    page_size: 25,
  };
  const list = useQuery({
    queryKey: keys.list(filters),
    queryFn: ({ signal }) => api.staffQueries.list(filters, signal),
    placeholderData: keepPreviousData,
  });
  const options = useQuery({
    queryKey: keys.options,
    queryFn: ({ signal }) => api.staffQueries.options(signal),
    enabled: admin,
  });
  const counts = list.data?.counts;

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Queries' }]}
        title={admin ? 'Queries from families' : 'Queries assigned to me'}
        description={
          admin
            ? 'Questions, complaints and suggestions sent from the parent and student portal. Answer them, or assign one to a teacher.'
            : 'Questions the college office asked you to answer. Your reply goes to the parent or student who asked.'
        }
      />
      {counts ? (
        <StatGrid columns={3} className="mb-6">
          <StatCard label="New" value={counts.open} icon={MessageCircleQuestion} tone="info" />
          <StatCard
            label="In progress"
            value={counts.in_progress}
            icon={Clock}
            tone={counts.in_progress ? 'warning' : 'neutral'}
          />
          {admin ? (
            <StatCard
              label="Not assigned"
              value={counts.unassigned}
              icon={UserX}
              tone={counts.unassigned ? 'danger' : 'neutral'}
            />
          ) : null}
        </StatGrid>
      ) : null}
      <Card>
        <ListToolbar
          label="Search queries"
          placeholder="Subject, sender or student"
          value={q}
          onSearch={(value) => {
            setQ(value.trim());
            setPage(1);
          }}
        >
          <SelectField
            label="Status"
            className="max-sm:col-span-full"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as StaffQueryQuery['status']);
              setPage(1);
            }}
            options={[
              { value: 'active', label: 'Needs an answer' },
              { value: '', label: 'All' },
              { value: 'open', label: 'New' },
              { value: 'in_progress', label: 'In progress' },
              { value: 'resolved', label: 'Answered' },
              { value: 'closed', label: 'Closed' },
            ]}
          />
          {admin ? (
            <SelectField
              label="Assigned"
              value={assigned}
              onChange={(e) => {
                setAssigned(e.target.value as StaffQueryQuery['assigned']);
                setPage(1);
              }}
              options={[
                { value: '', label: 'Anyone' },
                { value: 'unassigned', label: 'Not assigned' },
                { value: 'assigned', label: 'Assigned to a teacher' },
                { value: 'me', label: 'Assigned to me' },
              ]}
            />
          ) : null}
          <SelectField
            label="Topic"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value as QueryCategory);
              setPage(1);
            }}
            options={[
              { value: '', label: 'All topics' },
              ...(options.data?.categories ?? []).map((c) => ({ value: c.value, label: c.label })),
            ]}
          />
        </ListToolbar>
        <QueryBlock query={list} label="queries">
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState
                icon={<CircleCheck className="size-5" aria-hidden />}
                title="No queries here"
                description={
                  status === 'active'
                    ? 'Every query has been answered.'
                    : 'No query matches these filters.'
                }
              />
            ) : (
              <>
                <Table caption="Queries">
                  <thead>
                    <tr>
                      <Th>Query</Th>
                      <Th>From</Th>
                      <Th>Status</Th>
                      {admin ? <Th>Assigned to</Th> : null}
                      <Th>Received</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => (
                      <Tr key={row.id}>
                        <Td>
                          <Link
                            to={`/queries/${row.id}`}
                            className="font-medium text-ink hover:underline"
                          >
                            {row.subject}
                          </Link>
                          <p className="text-xs text-ink-muted">
                            {row.category_label}
                            {row.priority === 'high' ? ' · high priority' : ''}
                          </p>
                        </Td>
                        <Td>
                          <PersonCell
                            name={row.submitted_by_name}
                            detail={`${roleLabel(row.submitted_by_role as never)}${
                              row.student_name
                                ? ` · ${row.relationship ? `${titleCase(row.relationship)} of ` : ''}${row.student_name}`
                                : ''
                            }`}
                          />
                        </Td>
                        <Td>
                          <Badge tone={STATUS[row.status].tone} dot>
                            {STATUS[row.status].label}
                          </Badge>
                        </Td>
                        {admin ? <Td>{row.assigned_to_name ?? '–'}</Td> : null}
                        <Td className="whitespace-nowrap">{formatDateTime(row.created_at)}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination
                  page={data.page}
                  pageSize={data.page_size}
                  total={data.total}
                  onPageChange={setPage}
                />
              </>
            )
          }
        </QueryBlock>
      </Card>
    </>
  );
}

function errorsOf(error: unknown): Record<string, string[]> {
  return error instanceof ApiClientError && error.details
    ? (error.details as Record<string, string[]>)
    : {};
}

/** One query: the message, who sent it, assignment (admins) and the reply. */
export function QueryDetailPage() {
  const { queryId = '' } = useParams();
  const { api, hasRole } = useAuth();
  const admin = hasRole('SUPER_ADMIN', 'COLLEGE_ADMIN');
  const client = useQueryClient();
  const toast = useToast();
  const detail = useQuery({
    queryKey: keys.one(queryId),
    queryFn: ({ signal }) => api.staffQueries.get(queryId, signal),
  });
  const options = useQuery({
    queryKey: keys.options,
    queryFn: ({ signal }) => api.staffQueries.options(signal),
    enabled: admin,
  });
  const [assignee, setAssignee] = useState<string | null>(null);
  const [priority, setPriority] = useState<string | null>(null);
  const [reply, setReply] = useState<string | null>(null);
  const [resolve, setResolve] = useState(true);

  const done = (title: string) => (data: unknown) => {
    client.setQueryData(keys.one(queryId), data);
    void client.invalidateQueries({ queryKey: keys.all });
    toast.success(title);
  };
  const assign = useMutation({
    mutationFn: () =>
      api.staffQueries.assign(queryId, {
        assigned_to: (assignee ?? detail.data?.assigned_to ?? '') || null,
        priority: priority ?? detail.data?.priority,
      }),
    onSuccess: done('Assignment saved'),
    onError: (e) => toast.error('Could not assign', problemText(e)),
  });
  const [note, setNote] = useState('');
  const addNote = useMutation({
    mutationFn: () => api.staffQueries.addNote(queryId, note),
    onSuccess: (data) => {
      setNote('');
      done('Note added')(data);
    },
  });
  const respond = useMutation({
    mutationFn: () => api.staffQueries.respond(queryId, { response: reply ?? '', resolve }),
    onSuccess: (data) => {
      setReply(null);
      done('Reply sent')(data);
    },
  });
  const setStatus = useMutation({
    mutationFn: (status: 'open' | 'in_progress' | 'closed') =>
      api.staffQueries.setStatus(queryId, status),
    onSuccess: done('Status changed'),
    onError: (e) => toast.error('Could not change the status', problemText(e)),
  });

  return (
    <QueryBlock
      query={detail}
      label="query"
      page={{ title: 'Query', crumbs: [{ label: 'Queries', to: '/queries' }] }}
    >
      {(q) => {
        const replyErrors = errorsOf(respond.error);
        const noteErrors = errorsOf(addNote.error);
        return (
          <>
            <AdminHeader
              crumbs={[{ label: 'Queries', to: '/queries' }, { label: q.subject }]}
              hero
              title={
                <span className="flex flex-wrap items-center gap-3">
                  {q.subject}
                  <Badge tone={STATUS[q.status].tone} dot>
                    {STATUS[q.status].label}
                  </Badge>
                </span>
              }
              description={`${q.category_label} · received ${formatDateTime(q.created_at)}`}
            />
            <div className="grid gap-6 lg:grid-cols-3">
              <div className="space-y-6 lg:col-span-2">
                <Card>
                  <CardHeader icon={Mail} tone="accent" title="Message" />
                  <CardBody>
                    <p className="text-sm whitespace-pre-line text-ink">{q.message}</p>
                    {q.attachments?.length ? (
                      <ul className="mt-3 space-y-2" aria-label="Files from the sender">
                        {q.attachments.map((a) => (
                          <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="text-ink">{a.original_name}</span>
                            <span className="text-xs text-ink-muted">{fileSize(a.size_bytes)}</span>
                            <DownloadButton
                              label="Open"
                              fileName={a.original_name}
                              fetchFile={() => api.staffQueries.attachmentFile(a.id)}
                            />
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </CardBody>
                </Card>
                <Card>
                  <CardHeader
                    icon={History}
                    tone="info"
                    title="History"
                    description="Every reply, note and change, oldest first. Internal notes and assignments are never shown to the sender."
                  />
                  <CardBody>
                    <QueryTimeline events={q.history ?? []} />
                  </CardBody>
                </Card>
                <Card>
                  <CardHeader
                    icon={Reply}
                    tone="success"
                    title="Reply"
                    description="The sender sees every reply in the portal and gets an in-app notice."
                  />
                  <CardBody>
                    {q.can_respond ? (
                      <form
                        className="space-y-3"
                        noValidate
                        onSubmit={(e: FormEvent) => {
                          e.preventDefault();
                          respond.mutate();
                        }}
                      >
                        {respond.isError && !Object.keys(replyErrors).length ? (
                          <Alert tone="danger">{problemText(respond.error)}</Alert>
                        ) : null}
                        <TextAreaField
                          label="Reply to the sender"
                          rows={6}
                          maxLength={5000}
                          value={reply ?? ''}
                          onChange={(e) => setReply(e.target.value)}
                          error={replyErrors.response}
                        />
                        <CheckboxField
                          label="Mark as answered"
                          checked={resolve}
                          onChange={(e) => setResolve(e.target.checked)}
                        />
                        <Button type="submit" disabled={respond.isPending}>
                          {q.response ? 'Send another reply' : 'Send reply'}
                        </Button>
                      </form>
                    ) : (
                      <p className="text-sm text-ink-muted">
                        {q.status === 'closed'
                          ? 'This query is closed. Reopen it to reply.'
                          : 'Only the assigned teacher or the office can reply.'}
                      </p>
                    )}
                  </CardBody>
                </Card>
                {q.can_respond ? (
                  <Card>
                    <CardHeader
                      icon={StickyNote}
                      tone="warning"
                      title="Internal note"
                      description="For staff only: the sender never sees notes."
                    />
                    <CardBody>
                      <form
                        className="space-y-3"
                        noValidate
                        onSubmit={(e: FormEvent) => {
                          e.preventDefault();
                          addNote.mutate();
                        }}
                      >
                        {addNote.isError && !Object.keys(noteErrors).length ? (
                          <Alert tone="danger">{problemText(addNote.error)}</Alert>
                        ) : null}
                        <TextAreaField
                          label="Note for staff"
                          rows={3}
                          maxLength={5000}
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          error={noteErrors.note}
                        />
                        <Button type="submit" variant="secondary" disabled={addNote.isPending}>
                          Add note
                        </Button>
                      </form>
                    </CardBody>
                  </Card>
                ) : null}
              </div>
              <div className="space-y-6">
                <Card>
                  <CardHeader icon={UserRound} title="From" />
                  <CardBody>
                    <DescriptionList
                      items={[
                        {
                          label: 'Sender',
                          value: `${q.submitted_by_name} (${roleLabel(q.submitted_by_role as never)})`,
                        },
                        {
                          label: 'About',
                          value: q.student_name
                            ? `${q.student_name} · ${q.enrollment_no}${q.relationship ? ` (${titleCase(q.relationship).toLowerCase()})` : ''}`
                            : 'General question',
                        },
                      ]}
                    />
                    {q.guardians?.length ? (
                      <>
                        <h3 className="mt-4 mb-2 text-xs font-medium text-ink-muted">
                          Guardians on record
                        </h3>
                        <ul className="space-y-1 text-sm">
                          {q.guardians.map((g) => (
                            <li key={`${g.full_name}-${g.phone}`}>
                              {g.full_name}{' '}
                              <span className="text-ink-muted">
                                ({titleCase(g.relationship).toLowerCase()}) · {g.phone}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                  </CardBody>
                </Card>
                {admin ? (
                  <Card>
                    <CardHeader icon={UserCheck} tone="info" title="Assignment" />
                    <CardBody className="space-y-3">
                      <SelectField
                        label="Answered by"
                        value={assignee ?? q.assigned_to ?? ''}
                        onChange={(e) => setAssignee(e.target.value)}
                        disabled={q.status === 'closed'}
                        options={[
                          { value: '', label: 'The office (not assigned)' },
                          ...(options.data?.assignees ?? []).map((a) => ({
                            value: a.profile_id,
                            label: `${a.full_name} (${a.role === 'TEACHER' ? (a.employee_no ?? 'teacher') : 'administrator'})`,
                          })),
                        ]}
                      />
                      <SelectField
                        label="Priority"
                        value={priority ?? q.priority}
                        onChange={(e) => setPriority(e.target.value)}
                        disabled={q.status === 'closed'}
                        options={[
                          { value: 'low', label: 'Low' },
                          { value: 'normal', label: 'Normal' },
                          { value: 'high', label: 'High' },
                        ]}
                      />
                      <Button
                        variant="secondary"
                        disabled={assign.isPending || q.status === 'closed'}
                        onClick={() => assign.mutate()}
                      >
                        Save assignment
                      </Button>
                      {q.assigned_at ? (
                        <p className="text-xs text-ink-muted">
                          Assigned {formatDateTime(q.assigned_at)}
                        </p>
                      ) : null}
                      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                        {q.status === 'closed' ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setStatus.mutate('open')}
                          >
                            Reopen
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setStatus.mutate('closed')}
                          >
                            Close query
                          </Button>
                        )}
                      </div>
                    </CardBody>
                  </Card>
                ) : null}
              </div>
            </div>
          </>
        );
      }}
    </QueryBlock>
  );
}

const EVENT_TEXT: Record<QueryEvent['kind'], string> = {
  submitted: 'Query received',
  reply: 'Reply sent',
  follow_up: 'Sender wrote again',
  note: 'Internal note',
  assigned: 'Assigned',
  unassigned: 'Returned to the office',
  status: 'Status changed',
  closed: 'Closed',
  reopened: 'Reopened',
};

/** The query's history for staff, oldest first. */
function QueryTimeline({ events }: { events: QueryEvent[] }) {
  if (!events.length) return <p className="text-sm text-ink-muted">Nothing yet.</p>;
  return (
    <ol className="space-y-3" aria-label="Query history">
      {events.map((e) => (
        <li
          key={e.id}
          className={
            e.kind === 'note'
              ? 'rounded-tile border border-warning/25 bg-warning-soft p-4'
              : e.kind === 'reply' || e.kind === 'submitted' || e.kind === 'follow_up'
                ? 'rounded-tile border border-line bg-subtle/40 p-4'
                : 'px-3 text-xs text-ink-muted'
          }
        >
          <p className="text-xs text-ink-muted">
            <span className="font-medium text-ink">{EVENT_TEXT[e.kind]}</span>
            {e.kind === 'assigned' && e.assigned_to_name ? ` to ${e.assigned_to_name}` : ''}
            {e.kind === 'status' && e.to_status ? ` to ${STATUS[e.to_status].label}` : ''}
            {e.actor_name ? ` · ${e.actor_name}` : ''} · {formatDateTime(e.created_at)}
          </p>
          {e.body && e.kind !== 'submitted' ? (
            <p className="mt-1 text-sm whitespace-pre-line text-ink">{e.body}</p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** Guardians' email changes and students' corrections: the office approves or rejects. */
export function ContactRequestsPage() {
  const { api } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const list = useQuery({
    queryKey: [...keys.contacts(status), page],
    queryFn: ({ signal }) =>
      api.contactRequests.list({ status: status || undefined, page, page_size: 25 }, signal),
    placeholderData: keepPreviousData,
  });
  const refresh = () => void client.invalidateQueries({ queryKey: ['contact-requests'] });
  const approve = useMutation({
    mutationFn: (id: string) => api.contactRequests.approve(id),
    onSuccess: () => {
      toast.success('Approved', 'The change is saved. A new email must be verified by its owner.');
      refresh();
    },
    onError: (e) => toast.error('Could not approve', problemText(e)),
  });
  const reject = useMutation({
    mutationFn: () => api.contactRequests.reject(rejecting ?? '', note),
    onSuccess: () => {
      toast.success('Request rejected');
      setRejecting(null);
      setNote('');
      refresh();
    },
  });
  const rejectErrors = errorsOf(reject.error);

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'People' }, { label: 'Change requests' }]}
        title="Change requests"
        description="Guardians and students change their phone numbers in the portal themselves. A guardian's email, and a student's name, date of birth or email, wait here: check them against the college's records before approving. An approved email must be verified again by its owner."
      />
      <Card>
        <FilterBar>
          <SelectField
            className="sm:min-w-64"
            label="Show"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: 'pending', label: 'Waiting for a decision' },
              { value: 'approved', label: 'Approved' },
              { value: 'rejected', label: 'Rejected' },
              { value: 'cancelled', label: 'Withdrawn' },
              { value: '', label: 'All' },
            ]}
          />
        </FilterBar>
        <QueryBlock query={list} label="requests">
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState
                icon={<MessageSquare className="size-5" aria-hidden />}
                title="No requests"
                description={status === 'pending' ? 'No change is waiting.' : 'Nothing to show.'}
              />
            ) : (
              <>
                <Table caption="Change requests">
                  <thead>
                    <tr>
                      <Th>Who</Th>
                      <Th>Change</Th>
                      <Th>Requested</Th>
                      <Th>Decision</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((r) => (
                      <Tr key={r.id}>
                        <Td>
                          {r.requester_kind === 'student' ? (
                            <PersonCell
                              name={r.student_name ?? 'Student'}
                              to={`/students/${r.student_id}`}
                              detail={`Student${r.enrollment_no ? ` · ${r.enrollment_no}` : ''}`}
                            />
                          ) : (
                            <PersonCell
                              name={r.parent_name ?? 'Parent'}
                              to={`/parents/${r.parent_id}`}
                              detail={`${r.phone ?? ''}${r.children ? ` · parent of ${r.children}` : ''}`}
                            />
                          )}
                        </Td>
                        <Td>
                          <p className="text-xs font-medium text-ink-muted">
                            {r.field_label ?? 'Email'}
                          </p>
                          <span className="text-ink-muted line-through">
                            {r.old_value ?? 'none'}
                          </span>
                          <br />
                          <span className="font-medium">{r.new_value}</span>
                          {r.note ? <p className="text-xs text-ink-muted">“{r.note}”</p> : null}
                        </Td>
                        <Td className="whitespace-nowrap">{formatDateTime(r.created_at)}</Td>
                        <Td>
                          {r.status === 'pending' ? (
                            <div className="flex flex-wrap gap-2">
                              <Button
                                size="sm"
                                disabled={approve.isPending}
                                onClick={() => approve.mutate(r.id)}
                              >
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setRejecting(r.id);
                                  reject.reset();
                                }}
                              >
                                Reject
                              </Button>
                            </div>
                          ) : (
                            <>
                              <Badge
                                tone={
                                  r.status === 'approved'
                                    ? 'success'
                                    : r.status === 'rejected'
                                      ? 'danger'
                                      : 'neutral'
                                }
                              >
                                {r.status === 'cancelled' ? 'Withdrawn' : titleCase(r.status)}
                              </Badge>
                              <p className="text-xs text-ink-muted">
                                {r.decided_by_name ? `${r.decided_by_name} · ` : ''}
                                {r.decided_at ? formatDateTime(r.decided_at) : ''}
                                {r.decision_note ? ` · ${r.decision_note}` : ''}
                              </p>
                            </>
                          )}
                          {rejecting === r.id ? (
                            <form
                              className="mt-3 space-y-2"
                              noValidate
                              onSubmit={(e) => {
                                e.preventDefault();
                                reject.mutate();
                              }}
                            >
                              <TextField
                                label="Reason (shown to the guardian)"
                                value={note}
                                maxLength={500}
                                onChange={(e) => setNote(e.target.value)}
                                error={rejectErrors.note}
                              />
                              <div className="flex flex-wrap gap-2">
                                <Button size="sm" type="submit" disabled={reject.isPending}>
                                  Reject request
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  type="button"
                                  onClick={() => setRejecting(null)}
                                >
                                  Cancel
                                </Button>
                              </div>
                            </form>
                          ) : null}
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination
                  page={data.page}
                  pageSize={data.page_size}
                  total={data.total}
                  onPageChange={setPage}
                />
              </>
            )
          }
        </QueryBlock>
      </Card>
    </>
  );
}
