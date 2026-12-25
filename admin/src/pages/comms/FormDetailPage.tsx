import type {
  AssignmentStatus,
  FormAssignmentDetail,
  FormAssignmentQuery,
  FormDetail,
  SubmissionDocument,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  DownloadButton,
  SubmissionTimeline,
  formatDateTime,
  roleLabel,
  saveFile,
} from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  ConfirmDialog,
  DescriptionList,
  DialogPresence,
  EmptyState,
  SelectField,
  StatCard,
  StatGrid,
  Table,
  Td,
  TextAreaField,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  BellRing,
  CheckCircle2,
  FileDown,
  Lock,
  Pencil,
  RotateCcw,
  Send,
  Trash2,
  Users,
  XCircle,
  ListChecks,
  UsersRound,
  Inbox,
  MessageSquareText,
  FolderOpen,
  History,
  Layers,
  Clock,
  CircleDashed,
  CalendarClock,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { FormModal } from '../../components/FormModal';
import {
  AdminHeader,
  ListToolbar,
  PagedBody,
  QueryBlock,
  PersonCell,
} from '../../components/ListParts';
import { PAGE_SIZE, fieldErrorsOf, problemText, useListState } from '../../lib/admin';
import {
  ASSIGNMENT_STATUS_LABEL,
  ASSIGNMENT_STATUS_TONE,
  DOCUMENT_STATUS_LABEL,
  DOCUMENT_STATUS_TONE,
  FORM_STATUS_LABEL,
  FORM_STATUS_TONE,
  FORM_TYPE_LABEL,
  TEMPLATE_LABEL,
  commsKeys,
  fileSize,
  invalidateOthers,
  toLocalInput,
} from '../../lib/comms';

const ASSIGNMENT_FILTERS = [
  { value: 'incomplete', label: 'Not complete (to do or returned)' },
  ...(Object.keys(ASSIGNMENT_STATUS_LABEL) as AssignmentStatus[]).map((s) => ({
    value: s,
    label: ASSIGNMENT_STATUS_LABEL[s],
  })),
];

type Action = 'publish' | 'close' | 'reopen' | 'archive' | 'delete' | 'remind' | 'sync';

const ACTION_COPY: Record<Action, { title: string; body: string; label: string; done: string }> = {
  publish: {
    title: 'Publish this form?',
    body: 'Every student in the chosen groups is assigned the form, and they and their parents are told about it.',
    label: 'Publish form',
    done: 'Form published',
  },
  close: {
    title: 'Close this form?',
    body: 'No further submissions are accepted and reminders stop. An administrator can still reopen it for one student.',
    label: 'Close form',
    done: 'Form closed',
  },
  reopen: {
    title: 'Reopen this form?',
    body: 'Submissions are accepted again and reminders resume.',
    label: 'Reopen form',
    done: 'Form reopened',
  },
  archive: {
    title: 'Archive this form?',
    body: 'It stays in the records with its submissions but can no longer be changed or reopened.',
    label: 'Archive form',
    done: 'Form archived',
  },
  delete: {
    title: 'Delete this draft?',
    body: 'The draft and its questions are removed. This cannot be undone.',
    label: 'Delete draft',
    done: 'Draft deleted',
  },
  remind: {
    title: 'Remind everyone who has not finished?',
    body: 'Students and parents of every incomplete submission get a reminder now. Each family is reminded at most once a day this way.',
    label: 'Send reminders',
    done: 'Reminders queued',
  },
  sync: {
    title: 'Add students who joined the groups?',
    body: 'Students who joined the chosen groups since publication are assigned and told about the form. The reminder job also does this automatically.',
    label: 'Add new students',
    done: 'Students updated',
  },
};

/** One form: its status, counts, who has submitted, and the actions on it. */
export function FormDetailPage() {
  const { formId = '' } = useParams();
  const { api } = useAuth();
  const form = useQuery({
    queryKey: commsKeys.form(formId),
    queryFn: ({ signal }) => api.forms.get(formId, signal),
  });
  return (
    <QueryBlock
      query={form}
      label="form"
      page={{ title: 'Form', crumbs: [{ label: 'Forms', to: '/forms' }] }}
    >
      {(data) => <FormView form={data} />}
    </QueryBlock>
  );
}

function FormView({ form }: { form: FormDetail }) {
  const { api } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [action, setAction] = useState<Action | null>(null);
  const [exporting, setExporting] = useState<'csv' | 'pdf' | null>(null);

  const run = useMutation({
    mutationFn: async (which: Action) => {
      switch (which) {
        case 'publish':
          return api.forms.publish(form.id);
        case 'close':
          return api.forms.close(form.id);
        case 'reopen':
          return api.forms.reopen(form.id);
        case 'archive':
          return api.forms.archive(form.id);
        case 'delete':
          return api.forms.remove(form.id);
        case 'remind':
          return api.forms.remind(form.id);
        case 'sync':
          return api.forms.sync(form.id);
      }
    },
    onSuccess: (result, which) => {
      setAction(null);
      if (result && typeof result === 'object' && 'fields' in result) {
        queryClient.setQueryData(commsKeys.form(form.id), result);
        void invalidateOthers(queryClient, commsKeys.forms, form.id);
      } else {
        void queryClient.invalidateQueries({ queryKey: commsKeys.forms });
      }
      if (which === 'delete') {
        toast.success('Draft deleted');
        navigate('/forms');
        return;
      }
      const sent =
        result && typeof result === 'object' && 'published' in result && result.published
          ? ` · ${result.published.assigned} students assigned, ${result.published.notifications} messages`
          : result &&
              typeof result === 'object' &&
              'notifications' in result &&
              typeof result.notifications === 'number'
            ? ` · ${result.notifications} message${result.notifications === 1 ? '' : 's'}`
            : '';
      toast.success(`${ACTION_COPY[which].done}${sent}`);
    },
    onError: (error) => toast.error(problemText(error)),
  });

  async function exportReport(format: 'csv' | 'pdf') {
    setExporting(format);
    try {
      const { blob, fileName } = await api.forms.report(form.id, { format });
      saveFile(blob, fileName ?? `form-submissions.${format}`);
    } catch (error) {
      toast.error(problemText(error));
    } finally {
      setExporting(null);
    }
  }

  const c = form.counts;
  const actions: {
    key: Action;
    show: boolean;
    icon: typeof Send;
    variant: 'primary' | 'secondary' | 'ghost';
  }[] = [
    { key: 'publish', show: form.status === 'draft', icon: Send, variant: 'primary' },
    {
      key: 'remind',
      show: form.status === 'published' && c.pending + c.resubmission_requested > 0,
      icon: BellRing,
      variant: 'secondary',
    },
    { key: 'sync', show: form.status === 'published', icon: Users, variant: 'ghost' },
    { key: 'close', show: form.status === 'published', icon: Lock, variant: 'secondary' },
    { key: 'reopen', show: form.status === 'closed', icon: RotateCcw, variant: 'secondary' },
    { key: 'archive', show: form.status === 'closed', icon: Archive, variant: 'ghost' },
    { key: 'delete', show: form.status === 'draft', icon: Trash2, variant: 'ghost' },
  ];

  return (
    <>
      <AdminHeader
        hero
        crumbs={[{ label: 'Forms', to: '/forms' }, { label: form.title }]}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {form.title}
            <Badge tone={FORM_STATUS_TONE[form.status]}>{FORM_STATUS_LABEL[form.status]}</Badge>
          </span>
        }
        description={`${FORM_TYPE_LABEL[form.form_type]} · ${
          form.due_at ? `closes ${formatDateTime(form.due_at)}` : 'no closing date'
        }${form.opens_at ? ` · opens ${formatDateTime(form.opens_at)}` : ''}`}
        actions={
          form.can_manage ? (
            <div className="flex flex-wrap gap-2">
              {actions
                .filter((a) => a.show)
                .map(({ key, icon: Icon, variant }) => (
                  <Button
                    key={key}
                    variant={variant}
                    leadingIcon={<Icon className="size-4" aria-hidden />}
                    onClick={() => setAction(key)}
                  >
                    {ACTION_COPY[key].label}
                  </Button>
                ))}
              {form.status !== 'archived' ? (
                <Link
                  to={`/forms/${form.id}/edit`}
                  className={buttonStyles({ variant: 'secondary' })}
                >
                  <Pencil className="size-4" aria-hidden />
                  Edit
                </Link>
              ) : null}
            </div>
          ) : null
        }
      />

      {form.description ? (
        <p className="mb-6 max-w-3xl text-sm text-ink-muted">{form.description}</p>
      ) : null}

      {form.status !== 'draft' ? (
        <StatGrid columns={5} className="mb-6">
          <StatCard label="Assigned" value={c.total} icon={UsersRound} tone="brand" />
          <StatCard
            label="Waiting for review"
            value={c.submitted}
            icon={Clock}
            tone={c.submitted ? 'warning' : 'neutral'}
          />
          <StatCard
            label="Not complete"
            value={c.pending + c.resubmission_requested}
            icon={CircleDashed}
            tone="accent"
          />
          <StatCard label="Approved" value={c.approved} icon={CheckCircle2} tone="success" />
          <StatCard
            label="Submitted late"
            value={c.late}
            icon={CalendarClock}
            tone={c.late ? 'danger' : 'neutral'}
          />
        </StatGrid>
      ) : (
        <Alert tone="info" title="This form is a draft" className="mb-6">
          Nobody can see it yet. Check the questions and the groups, then publish it.
        </Alert>
      )}

      {form.status !== 'draft' ? (
        <Submissions form={form} exporting={exporting} onExport={exportReport} />
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={ListChecks} title="Questions and documents" />
          <CardBody>
            {form.fields.length === 0 && form.required_documents.length === 0 ? (
              <p className="text-sm text-ink-muted">None yet.</p>
            ) : (
              <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
                {form.fields.map((f) => (
                  <li key={f.key}>
                    {f.label}
                    {f.required ? '' : ' (optional)'}
                  </li>
                ))}
                {form.required_documents.map((d) => (
                  <li key={d.key}>
                    File: {d.label}
                    {d.required ? '' : ' (optional)'}
                  </li>
                ))}
              </ol>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader icon={UsersRound} tone="info" title="Groups and messages" />
          <CardBody className="flex flex-col gap-3 text-sm">
            {form.can_manage ? (
              <div className="flex flex-wrap gap-2">
                {form.targets.length === 0 ? (
                  <span className="text-ink-muted">No group chosen.</span>
                ) : (
                  form.targets.map((t) => (
                    <Badge key={`${t.target_type}:${t.target_id}`} tone="info">
                      {t.label}
                    </Badge>
                  ))
                )}
              </div>
            ) : null}
            {form.notifications && form.notifications.length > 0 ? (
              <ul className="flex flex-col gap-1" aria-label="Messages sent">
                {form.notifications.map((n) => (
                  <li key={n.template_code}>
                    {TEMPLATE_LABEL[n.template_code] ?? n.template_code}: {n.count}{' '}
                    <span className="text-ink-muted">(last {formatDateTime(n.last_at)})</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-muted">No messages sent yet.</p>
            )}
            <p className="text-xs text-ink-muted">
              Messages go to students and parents through the channels turned on under
              Notifications.
            </p>
          </CardBody>
        </Card>
      </div>

      <DialogPresence>
        {action ? (
          <ConfirmDialog
            open
            title={ACTION_COPY[action].title}
            confirmLabel={ACTION_COPY[action].label}
            tone={action === 'delete' ? 'danger' : 'primary'}
            busy={run.isPending}
            onConfirm={() => run.mutate(action)}
            onCancel={() => setAction(null)}
          >
            {ACTION_COPY[action].body}
          </ConfirmDialog>
        ) : null}
      </DialogPresence>
    </>
  );
}

function Submissions({
  form,
  exporting,
  onExport,
}: {
  form: FormDetail;
  exporting: 'csv' | 'pdf' | null;
  onExport(format: 'csv' | 'pdf'): void;
}) {
  const { api } = useAuth();
  const list = useListState('', ['status', 'late']);
  const query: FormAssignmentQuery = {
    status: (list.filters.status || undefined) as FormAssignmentQuery['status'],
    late: (list.filters.late || undefined) as FormAssignmentQuery['late'],
    q: list.q || undefined,
    page: list.page,
    page_size: PAGE_SIZE,
  };
  const rows = useQuery({
    queryKey: commsKeys.formAssignments(form.id, query),
    queryFn: ({ signal }) => api.forms.assignments(form.id, query, signal),
    placeholderData: keepPreviousData,
  });
  return (
    <Card>
      <CardHeader
        icon={Inbox}
        tone="accent"
        title="Submissions"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={exporting === 'csv'}
              leadingIcon={<FileDown className="size-4" aria-hidden />}
              onClick={() => onExport('csv')}
            >
              Export CSV
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={exporting === 'pdf'}
              leadingIcon={<FileDown className="size-4" aria-hidden />}
              onClick={() => onExport('pdf')}
            >
              Export PDF
            </Button>
          </div>
        }
      />
      <ListToolbar
        label="Search students"
        placeholder="Name or enrollment number"
        value={list.q}
        onSearch={list.setQuery}
      >
        <SelectField
          label="Status"
          placeholder="Any status"
          options={ASSIGNMENT_FILTERS}
          value={list.filters.status}
          onChange={(e) => list.setFilter('status', e.target.value)}
        />
        <SelectField
          label="Late"
          placeholder="Late or on time"
          options={[
            { value: 'true', label: 'Late only' },
            { value: 'false', label: 'On time only' },
          ]}
          value={list.filters.late}
          onChange={(e) => list.setFilter('late', e.target.value)}
        />
      </ListToolbar>
      <PagedBody
        query={rows}
        label="submissions"
        columns={5}
        isFiltered={list.isFiltered}
        onClear={list.clear}
        onPageChange={list.setPage}
        empty={
          <EmptyState
            title="Nobody is assigned"
            description="No active student matched the chosen groups."
          />
        }
      >
        {(items) => (
          <Table caption="Submissions">
            <thead>
              <tr>
                <Th>Student</Th>
                <Th>Status</Th>
                <Th>Submitted</Th>
                <Th>Files</Th>
                <Th>
                  <span className="sr-only">Open</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <Tr key={row.id}>
                  <Td>
                    <PersonCell
                      name={row.student_name}
                      detail={`${row.enrollment_no}${row.division_code ? ` · ${row.division_code}` : ''}${row.roll_no ? ` · roll ${row.roll_no}` : ''}`}
                    />
                  </Td>
                  <Td>
                    <span className="flex flex-wrap gap-1">
                      <Badge tone={ASSIGNMENT_STATUS_TONE[row.status]}>
                        {ASSIGNMENT_STATUS_LABEL[row.status]}
                      </Badge>
                      {row.is_late ? <Badge tone="warning">Late</Badge> : null}
                    </span>
                    {row.review_notes ? (
                      <p className="mt-1 text-xs text-ink-muted">{row.review_notes}</p>
                    ) : null}
                  </Td>
                  <Td>
                    {formatDateTime(row.submitted_at, '–')}
                    {row.submitted_by_name ? (
                      <p className="text-xs text-ink-muted">
                        by {row.submitted_by_name}
                        {row.submitted_by_role ? ` (${roleLabel(row.submitted_by_role)})` : ''}
                      </p>
                    ) : null}
                  </Td>
                  <Td className="tabular-nums">{row.document_count}</Td>
                  <Td className="text-right">
                    <Link
                      to={`/forms/submissions/${row.id}`}
                      className="text-sm font-medium text-brand-700 hover:underline"
                      aria-label={`Open the submission of ${row.student_name}`}
                    >
                      {row.status === 'submitted' && form.can_manage ? 'Review' : 'Open'}
                    </Link>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </PagedBody>
    </Card>
  );
}

// ------------------------------------------------------------------ one submission

/** One student's submission: answers, files, versions, timeline and the review. */
export function SubmissionReviewPage() {
  const { assignmentId = '' } = useParams();
  const { api } = useAuth();
  const detail = useQuery({
    queryKey: commsKeys.assignment(assignmentId),
    queryFn: ({ signal }) => api.forms.assignment(assignmentId, signal),
  });
  return (
    <QueryBlock
      query={detail}
      label="submission"
      page={{ title: 'Submission', crumbs: [{ label: 'Forms', to: '/forms' }] }}
    >
      {(data) => <SubmissionView detail={data} />}
    </QueryBlock>
  );
}

type DocDecision = { status: 'verified' | 'rejected' | ''; remarks: string };

function SubmissionView({ detail }: { detail: FormAssignmentDetail }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [decision, setDecision] = useState<'approve' | 'reject' | null>(null);
  const [remarks, setRemarks] = useState('');
  const [allowAgain, setAllowAgain] = useState(detail.form.allow_resubmission);
  const [docs, setDocs] = useState<Record<string, DocDecision>>({});
  const [reopening, setReopening] = useState(false);
  const latest = detail.versions[0];
  const current = detail.documents.filter((d) => d.verification_status !== 'superseded');
  const earlier = detail.documents.filter((d) => d.verification_status === 'superseded');

  const refresh = (data: FormAssignmentDetail) => {
    queryClient.setQueryData(commsKeys.assignment(detail.id), data);
    void invalidateOthers(queryClient, commsKeys.forms, detail.id);
  };
  const review = useMutation({
    mutationFn: () =>
      api.forms.review(detail.id, {
        decision: decision ?? 'approve',
        remarks: remarks.trim() || undefined,
        allow_resubmission: decision === 'reject' ? allowAgain : undefined,
        documents: Object.entries(docs)
          .filter(([, d]) => d.status !== '')
          .map(([id, d]) => ({
            id,
            status: d.status as 'verified' | 'rejected',
            remarks: d.remarks.trim() || undefined,
          })),
      }),
    onSuccess: (data) => {
      refresh(data);
      setDecision(null);
      setRemarks('');
      toast.success(
        data.status === 'approved'
          ? 'Approved. The student and parents are told.'
          : data.status === 'resubmission_requested'
            ? 'Returned for correction. The student and parents are told.'
            : 'Rejected. The student and parents are told.',
      );
    },
  });
  const errors = fieldErrorsOf(review.error);

  return (
    <>
      <AdminHeader
        crumbs={[
          { label: 'Forms', to: '/forms' },
          { label: detail.form.title, to: `/forms/${detail.form_id}` },
          { label: detail.student.full_name },
        ]}
        person={detail.student.full_name}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {detail.student.full_name}
            <Badge tone={ASSIGNMENT_STATUS_TONE[detail.status]}>
              {ASSIGNMENT_STATUS_LABEL[detail.status]}
            </Badge>
            {detail.is_late ? <Badge tone="warning">Late</Badge> : null}
          </span>
        }
        description={`${detail.student.enrollment_no}${
          detail.student.division_code ? ` · ${detail.student.division_code}` : ''
        } · ${detail.form.title}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {detail.can_review ? (
              <>
                <Button
                  leadingIcon={<CheckCircle2 className="size-4" aria-hidden />}
                  onClick={() => setDecision('approve')}
                >
                  Approve
                </Button>
                <Button
                  variant="secondary"
                  leadingIcon={<XCircle className="size-4" aria-hidden />}
                  onClick={() => setDecision('reject')}
                >
                  Reject or return
                </Button>
              </>
            ) : null}
            {detail.can_reopen && detail.form.status !== 'archived' ? (
              <Button
                variant="ghost"
                leadingIcon={<RotateCcw className="size-4" aria-hidden />}
                onClick={() => setReopening(true)}
              >
                Reopen for this student
              </Button>
            ) : null}
          </div>
        }
      />

      {detail.reopened_until && new Date(detail.reopened_until) > new Date() ? (
        <Alert tone="info" title="Reopened for this student" className="mb-6">
          They can submit until {formatDateTime(detail.reopened_until)}. {detail.reopen_reason}
        </Alert>
      ) : null}
      {detail.review_notes && detail.status !== 'submitted' ? (
        <Alert
          tone={detail.status === 'approved' ? 'success' : 'warning'}
          title="Review remarks"
          className="mb-6"
        >
          {detail.review_notes}
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader
              icon={MessageSquareText}
              title="Answers"
              description={
                latest
                  ? `Version ${latest.version}, sent ${formatDateTime(latest.submitted_at)}${
                      latest.submitted_by_name ? ` by ${latest.submitted_by_name}` : ''
                    }${latest.submitted_by_role ? ` (${roleLabel(latest.submitted_by_role)})` : ''}`
                  : 'Nothing submitted yet.'
              }
            />
            <CardBody className="py-1">
              {latest && detail.form.fields.length > 0 ? (
                <DescriptionList
                  items={detail.form.fields.map((field) => {
                    const value = latest.response[field.key];
                    return {
                      label: field.label,
                      value:
                        value === undefined || value === ''
                          ? '–'
                          : typeof value === 'boolean'
                            ? value
                              ? 'Yes'
                              : 'No'
                            : String(value),
                    };
                  })}
                />
              ) : (
                <p className="py-3 text-sm text-ink-muted">
                  {latest ? 'This form has no questions.' : '–'}
                </p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              icon={FolderOpen}
              tone="accent"
              title="Documents"
              description={
                detail.can_review
                  ? 'Mark each file verified or rejected as part of the review (optional).'
                  : undefined
              }
            />
            <CardBody className="flex flex-col gap-4">
              {current.length === 0 ? <p className="text-sm text-ink-muted">No files.</p> : null}
              {current.map((doc) => (
                <DocumentReview
                  key={doc.id}
                  doc={doc}
                  label={
                    detail.form.required_documents.find((d) => d.key === doc.document_key)?.label ??
                    doc.title
                  }
                  editable={detail.can_review && doc.verification_status === 'pending'}
                  value={docs[doc.id] ?? { status: '', remarks: '' }}
                  onChange={(value) => setDocs((all) => ({ ...all, [doc.id]: value }))}
                  error={errors[`documents.${doc.id}`]}
                />
              ))}
              {earlier.length > 0 ? (
                <details className="text-sm">
                  <summary className="cursor-pointer text-ink-muted">
                    Earlier files ({earlier.length})
                  </summary>
                  <ul className="mt-2 flex flex-col gap-2">
                    {earlier.map((doc) => (
                      <li key={doc.id} className="flex flex-wrap items-center gap-2">
                        {doc.original_name} · version {doc.version} ·{' '}
                        {formatDateTime(doc.created_at)}
                        <DownloadButton
                          fileName={doc.original_name}
                          fetchFile={() => api.documents.file(doc.id)}
                        />
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </CardBody>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader icon={History} tone="info" title="History" />
            <CardBody>
              <SubmissionTimeline events={detail.events} />
            </CardBody>
          </Card>
          {detail.versions.length > 1 ? (
            <Card>
              <CardHeader icon={Layers} title="Versions" />
              <CardBody>
                <ul className="flex flex-col gap-2 text-sm">
                  {detail.versions.map((v) => (
                    <li key={v.id}>
                      Version {v.version} · {formatDateTime(v.submitted_at)}
                      {v.is_late ? ' · late' : ''} · {v.status.replace('_', ' ')}
                      {v.review_remarks ? (
                        <p className="text-ink-muted">{v.review_remarks}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          ) : null}
        </div>
      </div>

      <FormModal
        open={decision !== null}
        title={
          decision === 'approve' ? 'Approve this submission?' : 'Reject or return this submission?'
        }
        description="The student and their parents are told the outcome."
        submitLabel={
          decision === 'approve'
            ? 'Approve submission'
            : allowAgain
              ? 'Return for correction'
              : 'Reject submission'
        }
        busy={review.isPending}
        error={
          review.error && Object.keys(errors).length === 0 ? problemText(review.error) : undefined
        }
        onSubmit={() => review.mutate()}
        onClose={() => setDecision(null)}
      >
        <TextAreaField
          label={decision === 'approve' ? 'Remarks (optional)' : 'What must be corrected'}
          required={decision === 'reject'}
          rows={4}
          value={remarks}
          error={errors.remarks}
          onChange={(e) => setRemarks(e.target.value)}
        />
        {decision === 'reject' ? (
          <CheckboxField
            label="Let them correct it and send it again"
            hint="Untick to reject it for good."
            checked={allowAgain}
            onChange={(e) => setAllowAgain(e.target.checked)}
          />
        ) : null}
      </FormModal>

      <ReopenModal
        open={reopening}
        detail={detail}
        onClose={() => setReopening(false)}
        onDone={refresh}
      />
    </>
  );
}

function DocumentReview({
  doc,
  label,
  editable,
  value,
  onChange,
  error,
}: {
  doc: SubmissionDocument;
  label: string;
  editable: boolean;
  value: DocDecision;
  onChange(value: DocDecision): void;
  error?: string;
}) {
  const { api } = useAuth();
  return (
    <div className="flex flex-col gap-2 rounded-control border border-line p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <Badge tone={DOCUMENT_STATUS_TONE[doc.verification_status]}>
          {DOCUMENT_STATUS_LABEL[doc.verification_status]}
        </Badge>
        <span className="text-ink-muted">
          {doc.original_name} · {fileSize(doc.size_bytes)} · version {doc.version}
        </span>
        <span className="ml-auto">
          <DownloadButton
            label="Open file"
            fileName={doc.original_name}
            fetchFile={() => api.documents.file(doc.id)}
          />
        </span>
      </div>
      {doc.verification_remarks ? (
        <p className="text-sm text-ink-muted">{doc.verification_remarks}</p>
      ) : null}
      {editable ? (
        <div className="grid gap-3 md:grid-cols-[1fr_2fr]">
          <SelectField
            label="File decision"
            placeholder="Decide later"
            options={[
              { value: 'verified', label: 'Verified' },
              { value: 'rejected', label: 'Rejected' },
            ]}
            value={value.status}
            onChange={(e) =>
              onChange({ ...value, status: e.target.value as DocDecision['status'] })
            }
          />
          <TextField
            label="File remarks"
            hint={value.status === 'rejected' ? 'Required when rejecting.' : 'Optional.'}
            value={value.remarks}
            error={error}
            onChange={(e) => onChange({ ...value, remarks: e.target.value })}
          />
        </div>
      ) : null}
    </div>
  );
}

function ReopenModal({
  open,
  detail,
  onClose,
  onDone,
}: {
  open: boolean;
  detail: FormAssignmentDetail;
  onClose(): void;
  onDone(data: FormAssignmentDetail): void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const inAWeek = toLocalInput(new Date(Date.now() + 7 * 86_400_000).toISOString());
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState(inAWeek);
  const reopen = useMutation({
    mutationFn: () => api.forms.reopenAssignment(detail.id, { reason, until }),
    onSuccess: (data) => {
      onDone(data);
      onClose();
      toast.success('Reopened. The student and parents are told.');
    },
  });
  const errors = fieldErrorsOf(reopen.error);
  return (
    <FormModal
      open={open}
      title="Reopen the form for this student?"
      description="They can submit (again) until the time you choose, even if the form is closed or already reviewed."
      submitLabel="Reopen for student"
      busy={reopen.isPending}
      error={
        reopen.error && Object.keys(errors).length === 0 ? problemText(reopen.error) : undefined
      }
      onSubmit={() => reopen.mutate()}
      onClose={onClose}
    >
      <TextAreaField
        label="Reason"
        required
        rows={3}
        value={reason}
        error={errors.reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <TextField
        label="Open until"
        type="datetime-local"
        required
        value={until}
        error={errors.until}
        onChange={(e) => setUntil(e.target.value)}
      />
    </FormModal>
  );
}
