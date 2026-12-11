import {
  ApiClientError,
  type FormField,
  type PortalFormDetail,
  type PortalFormItem,
} from '@educonnect/api-client';
import {
  ASSIGNMENT_STATUS_LABEL,
  ASSIGNMENT_STATUS_TONE,
  DOCUMENT_STATUS_LABEL,
  DOCUMENT_STATUS_TONE,
  DownloadButton,
  SubmissionTimeline,
  errorMessage,
  fileSize,
  formatDateTime,
} from '@educonnect/screens';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  EmptyState,
  PageHeader,
  SelectField,
  Spinner,
  StatCard,
  TextAreaField,
  TextField,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, ClipboardList, Send } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../lib/api';

const formKeys = {
  overview: ['portal-forms', 'overview'] as const,
  detail: (id: string) => ['portal-forms', 'detail', id] as const,
};

const retry = (count: number, error: unknown) =>
  !(error instanceof ApiClientError && [403, 404].includes(error.status)) && count < 2;

const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

function Loading({ label }: { label: string }) {
  return (
    <div className="flex justify-center py-8">
      <Spinner label={label} />
    </div>
  );
}

function LoadError({ error, refetch, title }: { error: unknown; refetch(): void; title: string }) {
  return (
    <Alert
      tone="danger"
      title={title}
      action={
        <Button size="sm" variant="secondary" onClick={refetch}>
          Try again
        </Button>
      }
    >
      {errorMessage(error)}
    </Alert>
  );
}

function dueText(item: PortalFormItem): string {
  if (!item.due_at) return 'No closing date';
  return `${item.is_overdue ? 'Was due' : 'Due'} ${formatDateTime(item.due_at)}`;
}

/** Forms assigned to the signed-in student, or to the parent's children. */
export function FormsPage() {
  const overview = useQuery({
    queryKey: formKeys.overview,
    queryFn: ({ signal }) => api.forms.portal.list({}, signal),
    retry,
  });
  return (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Forms' }]} />
      <PageHeader
        title="Forms"
        description="Forms the college has asked you to fill in, with their deadlines and review results."
      />
      {overview.isPending ? (
        <Loading label="Loading forms" />
      ) : overview.isError ? (
        <LoadError
          error={overview.error}
          refetch={() => void overview.refetch()}
          title="Your forms could not be loaded"
        />
      ) : (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="To do"
              value={overview.data.summary.to_do}
              tone={overview.data.summary.to_do ? 'warning' : 'neutral'}
            />
            <StatCard
              label="Overdue"
              value={overview.data.summary.overdue}
              tone={overview.data.summary.overdue ? 'danger' : 'neutral'}
            />
            <StatCard label="Waiting for review" value={overview.data.summary.waiting_review} />
            <StatCard label="Approved" value={overview.data.summary.approved} tone="success" />
          </div>
          {overview.data.forms.length === 0 ? (
            <Card>
              <EmptyState
                icon={<ClipboardList className="size-5" aria-hidden />}
                title="No forms"
                description="When the college asks for information or documents, the form appears here and you get a message."
              />
            </Card>
          ) : (
            <Card>
              <ul className="divide-y divide-line">
                {overview.data.forms.map((item) => (
                  <li key={item.id}>
                    <Link
                      to={`/forms/${item.id}`}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-subtle/40"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                          {item.title}
                          <Badge tone={ASSIGNMENT_STATUS_TONE[item.status]}>
                            {ASSIGNMENT_STATUS_LABEL[item.status]}
                          </Badge>
                          {item.is_overdue ? <Badge tone="danger">Overdue</Badge> : null}
                          {item.is_late && item.status !== 'pending' ? (
                            <Badge tone="warning">Sent late</Badge>
                          ) : null}
                        </p>
                        <p className="text-sm text-ink-muted">
                          {overview.data.students.length > 1 ? `${item.student_name} · ` : ''}
                          {dueText(item)}
                          {!item.can_submit && item.closed_reason && item.status === 'pending'
                            ? ` · ${item.closed_reason}`
                            : ''}
                        </p>
                      </div>
                      <ChevronRight className="size-4 text-ink-muted" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </>
  );
}

type Answers = Record<string, string | number | boolean>;

function initialAnswers(detail: PortalFormDetail): Answers {
  const out: Answers = {};
  for (const field of detail.fields) {
    const previous = detail.response[field.key];
    out[field.key] = previous ?? (field.type === 'checkbox' ? false : '');
  }
  return out;
}

function FieldInput({
  field,
  value,
  error,
  disabled,
  onChange,
}: {
  field: FormField;
  value: string | number | boolean;
  error?: string;
  disabled: boolean;
  onChange(value: string | boolean): void;
}) {
  const common = {
    label: field.label,
    hint: field.help,
    error,
    disabled,
    required: field.required,
  };
  switch (field.type) {
    case 'textarea':
      return (
        <TextAreaField
          {...common}
          rows={4}
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case 'select':
      return (
        <SelectField
          {...common}
          placeholder="Choose…"
          options={(field.options ?? []).map((o) => ({ value: o, label: o }))}
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case 'checkbox':
      return (
        <div className="flex flex-col gap-1">
          <CheckboxField
            label={field.label}
            hint={field.help}
            disabled={disabled}
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
      );
    default:
      return (
        <TextField
          {...common}
          type={field.type === 'phone' ? 'tel' : field.type === 'text' ? 'text' : field.type}
          inputMode={field.type === 'number' ? 'decimal' : undefined}
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}

/** Fill in (or look back at) one assigned form. */
export function FormFillPage() {
  const { assignmentId = '' } = useParams();
  const detail = useQuery({
    queryKey: formKeys.detail(assignmentId),
    queryFn: ({ signal }) => api.forms.portal.get(assignmentId, signal),
    retry,
  });
  return (
    <>
      <Breadcrumbs
        items={[
          { label: 'Home', to: '/' },
          { label: 'Forms', to: '/forms' },
          { label: detail.data?.title ?? 'Form' },
        ]}
      />
      {detail.isPending ? (
        <Loading label="Loading form" />
      ) : detail.isError ? (
        <LoadError
          error={detail.error}
          refetch={() => void detail.refetch()}
          title="This form could not be loaded"
        />
      ) : (
        <FormFill
          key={`${detail.data.id}:${detail.data.submission_count}:${detail.data.status}`}
          detail={detail.data}
        />
      )}
    </>
  );
}

function FormFill({ detail }: { detail: PortalFormDetail }) {
  const queryClient = useQueryClient();
  const [answers, setAnswers] = useState<Answers>(() => initialAnswers(detail));
  const [files, setFiles] = useState<Record<string, File>>({});
  const [fileErrors, setFileErrors] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<{ late: boolean } | null>(null);
  const current = detail.documents.filter((d) => d.verification_status !== 'superseded');
  const currentByKey = new Map(current.map((d) => [d.document_key, d]));

  const submit = useMutation({
    mutationFn: () => api.forms.portal.submit(detail.id, answers, files),
    onSuccess: (result) => {
      setSent({ late: result.is_late });
      setFiles({});
      void queryClient.invalidateQueries({ queryKey: ['portal-forms'] });
      window.scrollTo?.({ top: 0 });
    },
  });
  const serverErrors: Record<string, string> = {};
  if (submit.error instanceof ApiClientError) {
    for (const [key, messages] of Object.entries(submit.error.fieldErrors)) {
      if (messages[0]) serverErrors[key] = messages[0];
    }
  }
  const general =
    submit.error && Object.keys(serverErrors).length === 0 ? errorMessage(submit.error) : null;

  function chooseFile(key: string, file: File | undefined) {
    const maxBytes = detail.upload_max_mb * 1024 * 1024;
    const next = { ...files };
    const problems = { ...fileErrors };
    delete problems[key];
    if (!file) {
      delete next[key];
    } else if (file.size === 0) {
      problems[key] = 'The file is empty.';
    } else if (file.size > maxBytes) {
      problems[key] = `The file is larger than ${detail.upload_max_mb} MB.`;
    } else if (file.type && !detail.accepted_types.includes(file.type)) {
      problems[key] = 'Upload a PDF, JPG or PNG file.';
    } else {
      next[key] = file;
    }
    setFiles(next);
    setFileErrors(problems);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (Object.keys(fileErrors).length > 0) return;
    submit.mutate();
  }

  const status = detail.status;
  const editable = detail.can_submit;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {detail.title}
            <Badge tone={ASSIGNMENT_STATUS_TONE[status]}>{ASSIGNMENT_STATUS_LABEL[status]}</Badge>
          </span>
        }
        description={`For ${detail.student_name} · ${dueText(detail)}`}
      />
      <div className="flex max-w-3xl flex-col gap-6">
        {sent ? (
          <Alert tone="success" title="Form sent">
            The college will review it and you will get a message with the result.
            {sent.late ? ' It was sent after the closing date, so it is marked late.' : ''}
          </Alert>
        ) : null}
        {status === 'resubmission_requested' && detail.review_notes ? (
          <Alert tone="warning" title="The college asked for a correction">
            {detail.review_notes}
          </Alert>
        ) : null}
        {status === 'rejected' && detail.review_notes ? (
          <Alert tone="danger" title="This form was rejected">
            {detail.review_notes}
          </Alert>
        ) : null}
        {status === 'approved' ? (
          <Alert tone="success" title="Approved">
            {detail.review_notes ?? 'The college has approved this form.'}
          </Alert>
        ) : null}
        {!editable && detail.closed_reason && status !== 'approved' && status !== 'rejected' ? (
          <Alert tone="info" title="You cannot send this form now">
            {detail.closed_reason}
          </Alert>
        ) : null}
        {editable && detail.would_be_late ? (
          <Alert tone="warning" title="The closing date has passed">
            You can still send it, but it will be marked late.
          </Alert>
        ) : null}
        {editable && status === 'submitted' ? (
          <Alert tone="info" title="Already sent">
            It is waiting for review. Sending it again replaces what you sent.
          </Alert>
        ) : null}
        {detail.description ? <p className="text-sm text-ink-muted">{detail.description}</p> : null}

        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
          {general ? (
            <Alert tone="danger" title="Not sent">
              {general}
            </Alert>
          ) : null}
          {detail.fields.length > 0 ? (
            <Card>
              <CardHeader title="Your answers" />
              <CardBody className="flex flex-col gap-4">
                {detail.fields.map((field) => (
                  <FieldInput
                    key={field.key}
                    field={field}
                    value={answers[field.key] ?? ''}
                    disabled={!editable}
                    error={serverErrors[`response.${field.key}`]}
                    onChange={(value) => setAnswers((a) => ({ ...a, [field.key]: value }))}
                  />
                ))}
              </CardBody>
            </Card>
          ) : null}
          {detail.required_documents.length > 0 ? (
            <Card>
              <CardHeader
                title="Documents"
                description={`One PDF, JPG or PNG file each, up to ${detail.upload_max_mb} MB.`}
              />
              <CardBody className="flex flex-col gap-5">
                {detail.required_documents.map((doc) => {
                  const existing = currentByKey.get(doc.key);
                  const needsNew = !existing || existing.verification_status === 'rejected';
                  const inputId = `doc-${doc.key}`;
                  return (
                    <div key={doc.key} className="flex flex-col gap-2">
                      <label htmlFor={inputId} className="text-sm font-medium text-ink">
                        {doc.label}
                        {doc.required ? <span className="text-danger"> *</span> : ' (optional)'}
                      </label>
                      {doc.help ? <p className="text-sm text-ink-muted">{doc.help}</p> : null}
                      {existing ? (
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <Badge tone={DOCUMENT_STATUS_TONE[existing.verification_status]}>
                            {DOCUMENT_STATUS_LABEL[existing.verification_status]}
                          </Badge>
                          <span className="text-ink-muted">
                            {existing.original_name} · {fileSize(existing.size_bytes)}
                          </span>
                          <DownloadButton
                            label="Open"
                            fileName={existing.original_name}
                            fetchFile={() => api.documents.file(existing.id)}
                          />
                        </div>
                      ) : null}
                      {existing?.verification_remarks ? (
                        <p className="text-sm text-danger">{existing.verification_remarks}</p>
                      ) : null}
                      {editable ? (
                        <>
                          <input
                            id={inputId}
                            type="file"
                            accept={ACCEPT}
                            className="text-sm"
                            aria-describedby={`${inputId}-hint`}
                            onChange={(e) => chooseFile(doc.key, e.target.files?.[0])}
                          />
                          <p id={`${inputId}-hint`} className="text-xs text-ink-muted">
                            {existing && !needsNew
                              ? 'Choose a file only to replace the one you sent.'
                              : existing
                                ? 'Upload a new file to replace the rejected one.'
                                : 'Choose the file to upload.'}
                          </p>
                        </>
                      ) : null}
                      {(fileErrors[doc.key] ?? serverErrors[`documents.${doc.key}`]) ? (
                        <p role="alert" className="text-sm text-danger">
                          {fileErrors[doc.key] ?? serverErrors[`documents.${doc.key}`]}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </CardBody>
            </Card>
          ) : null}
          {editable ? (
            <div className="flex justify-end">
              <Button
                type="submit"
                loading={submit.isPending}
                leadingIcon={<Send className="size-4" aria-hidden />}
              >
                {status === 'pending' ? 'Send form' : 'Send again'}
              </Button>
            </div>
          ) : null}
        </form>

        <Card>
          <CardHeader title="History" />
          <CardBody>
            <SubmissionTimeline events={detail.events} />
          </CardBody>
        </Card>
      </div>
    </>
  );
}
