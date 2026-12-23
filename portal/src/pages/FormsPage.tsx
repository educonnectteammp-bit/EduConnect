import {
  ApiClientError,
  STRINGS,
  type FormField,
  type PortalFormDetail,
  type PortalFormItem,
} from '@educonnect/api-client';
import {
  DOCUMENT_STATUS_LABEL,
  DOCUMENT_STATUS_TONE,
  DownloadButton,
  SubmissionTimeline,
  errorMessage,
  familyFormStatus,
  fileSize,
  formatDateTime,
  FILE_ACCEPT,
} from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  ContentSkeleton,
  DateTile,
  EmptyState,
  IconTile,
  SelectField,
  StatCard,
  StatGrid,
  TextAreaField,
  TextField,
  useToast,
  FileField,
  RadioGroup,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CircleAlert,
  CircleCheck,
  ClipboardList,
  ClipboardPen,
  Clock,
  History,
  Paperclip,
  Send,
  Info,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { LoadError, PortalHeader } from '../components/PortalHeader';
import { RowLink } from '../components/RowLink';
import { api } from '../lib/api';

const formKeys = {
  overview: ['portal-forms', 'overview'] as const,
  detail: (id: string) => ['portal-forms', 'detail', id] as const,
};

const retry = (count: number, error: unknown) =>
  !(error instanceof ApiClientError && [403, 404].includes(error.status)) && count < 2;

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
      <PortalHeader
        crumbs={[{ label: 'Forms' }]}
        title="Forms"
        description="Forms the college has asked you to fill in, with their deadlines and review results."
      />
      {overview.isPending ? (
        <ContentSkeleton label="Loading forms" />
      ) : overview.isError ? (
        <LoadError
          error={overview.error}
          retry={() => void overview.refetch()}
          title="Your forms could not be loaded"
        />
      ) : (
        <>
          <StatGrid className="mb-6">
            <StatCard
              label="To do"
              value={overview.data.summary.to_do}
              icon={ClipboardPen}
              tone="accent"
            />
            <StatCard
              label="Overdue"
              value={overview.data.summary.overdue}
              icon={CircleAlert}
              tone={overview.data.summary.overdue ? 'danger' : 'brand'}
            />
            <StatCard
              label="Waiting for review"
              value={overview.data.summary.waiting_review}
              icon={Clock}
              tone="info"
            />
            <StatCard
              label="Approved"
              value={overview.data.summary.approved}
              icon={CircleCheck}
              tone="success"
            />
          </StatGrid>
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
              <CardHeader title="Your forms" icon={ClipboardList} tone="info" />
              <ul className="divide-y divide-line/70 pb-2">
                {overview.data.forms.map((item) => (
                  <RowLink
                    key={item.id}
                    to={`/forms/${item.id}`}
                    leading={
                      item.due_at ? (
                        <DateTile
                          value={item.due_at}
                          tone={item.is_overdue ? 'danger' : 'accent'}
                        />
                      ) : (
                        <IconTile icon={ClipboardList} tone="neutral" size="lg" />
                      )
                    }
                    title={item.title}
                    badges={
                      <>
                        <Badge tone={familyFormStatus(item).tone} dot>
                          {familyFormStatus(item).label}
                        </Badge>
                        {item.is_overdue ? <Badge tone="danger">Overdue</Badge> : null}
                        {item.is_late && item.status !== 'pending' ? (
                          <Badge tone="warning">Sent late</Badge>
                        ) : null}
                      </>
                    }
                    detail={
                      <>
                        {overview.data.students.length > 1 ? `${item.student_name} · ` : ''}
                        {dueText(item)}
                        {!item.can_submit && item.closed_reason && item.status === 'pending'
                          ? ` · ${item.closed_reason}`
                          : ''}
                      </>
                    }
                  />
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
    // A saved draft wins over what was sent before (S-49).
    const previous = detail.draft ? detail.draft[field.key] : detail.response[field.key];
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
    case 'radio':
      return (
        <RadioGroup
          legend={field.label}
          required={field.required}
          hint={field.help}
          error={error}
          options={(field.options ?? []).map((o) => ({ value: o, label: o }))}
          value={typeof value === 'string' ? value : null}
          disabled={disabled}
          onChange={onChange}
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
      {detail.isSuccess ? null : (
        <PortalHeader crumbs={[{ label: 'Forms', to: '/forms' }, { label: 'Form' }]} title="Form" />
      )}
      {detail.isPending ? (
        <ContentSkeleton label="Loading form" />
      ) : detail.isError ? (
        <LoadError
          error={detail.error}
          retry={() => void detail.refetch()}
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
  const [draftAt, setDraftAt] = useState<string | null>(detail.draft_saved_at ?? null);
  const toast = useToast();
  const t = STRINGS.forms;
  const saveDraft = useMutation({
    mutationFn: () => api.forms.portal.saveDraft(detail.id, answers),
    onSuccess: (r) => {
      setDraftAt(r.draft_saved_at);
      toast.success(t.draftSaved);
      void queryClient.invalidateQueries({ queryKey: ['portal-forms'] });
    },
  });
  const discardDraft = useMutation({
    mutationFn: () => api.forms.portal.discardDraft(detail.id),
    onSuccess: () => {
      setDraftAt(null);
      setAnswers(initialAnswers({ ...detail, draft: null }));
      toast.success(t.draftDiscarded);
      void queryClient.invalidateQueries({ queryKey: ['portal-forms'] });
    },
    onError: (e) => toast.error('Could not discard', errorMessage(e)),
  });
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
  const failed = submit.error ?? saveDraft.error;
  if (failed instanceof ApiClientError) {
    for (const [key, messages] of Object.entries(failed.fieldErrors)) {
      if (messages[0]) serverErrors[key] = messages[0];
    }
  }
  const general = failed && Object.keys(serverErrors).length === 0 ? errorMessage(failed) : null;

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
    saveDraft.reset();
    submit.mutate();
  }

  const status = detail.status;
  const editable = detail.can_submit;

  return (
    <>
      <PortalHeader
        crumbs={[{ label: 'Forms', to: '/forms' }, { label: detail.title }]}
        hero
        title={detail.title}
        description={`For ${detail.student_name} · ${dueText(detail)}`}
        actions={
          <Badge tone={familyFormStatus(detail).tone} dot>
            {familyFormStatus(detail).label}
          </Badge>
        }
      />
      <div className="flex max-w-3xl flex-col gap-6">
        {sent ? (
          <Alert tone="success" title="Form sent">
            The college will review it and you will get a message with the result.
            {sent.late ? ' It was sent after the closing date, so it is marked late.' : ''}
          </Alert>
        ) : null}
        {editable && draftAt ? (
          <Alert tone="info" title={t.draftSavedAt(formatDateTime(draftAt))}>
            {t.draftNote}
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
        {detail.description ? (
          <Card>
            <CardHeader title="What the college asks" icon={Info} tone="info" />
            <CardBody className="pt-1">
              <p className="text-[0.9375rem] leading-7 break-words whitespace-pre-line text-ink">
                {detail.description}
              </p>
            </CardBody>
          </Card>
        ) : null}

        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
          {general ? (
            <Alert tone="danger" title="Not sent">
              {general}
            </Alert>
          ) : null}
          {detail.fields.length > 0 ? (
            <Card>
              <CardHeader title="Your answers" icon={ClipboardPen} />
              <CardBody className="flex flex-col gap-5">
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
                icon={Paperclip}
                tone="accent"
              />
              <CardBody className="flex flex-col gap-4">
                {detail.required_documents.map((doc) => {
                  const existing = currentByKey.get(doc.key);
                  const needsNew = !existing || existing.verification_status === 'rejected';
                  const inputId = `doc-${doc.key}`;
                  return (
                    <div
                      key={doc.key}
                      className="flex flex-col gap-3 rounded-tile border border-line/70 bg-subtle/40 p-4"
                    >
                      {editable ? (
                        <FileField
                          accept={FILE_ACCEPT}
                          id={inputId}
                          label={
                            <>
                              {doc.label}
                              {doc.required ? (
                                <span className="text-danger"> *</span>
                              ) : (
                                ' (optional)'
                              )}
                            </>
                          }
                          hint={`${doc.help ? `${doc.help} ` : ''}${
                            existing && !needsNew
                              ? 'Choose a file only to replace the one you sent.'
                              : existing
                                ? 'Upload a new file to replace the rejected one.'
                                : 'Choose the file to upload.'
                          }`}
                          error={fileErrors[doc.key] ?? serverErrors[`documents.${doc.key}`]}
                          onChange={(f) => chooseFile(doc.key, f ?? undefined)}
                        />
                      ) : (
                        <p className="text-sm font-medium text-ink">{doc.label}</p>
                      )}
                      {existing ? (
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <Badge tone={DOCUMENT_STATUS_TONE[existing.verification_status]} dot>
                            {DOCUMENT_STATUS_LABEL[existing.verification_status]}
                          </Badge>
                          <span className="min-w-0 break-words text-ink-muted">
                            {existing.original_name} · {fileSize(existing.size_bytes)}
                          </span>
                          <DownloadButton
                            label="Open"
                            fileName={existing.original_name}
                            fetchFile={() => api.documents.file(existing.id)}
                          />
                        </div>
                      ) : editable ? null : (
                        <p className="text-sm text-ink-muted">No file was sent.</p>
                      )}
                      {existing?.verification_remarks ? (
                        <p className="text-sm text-danger">{existing.verification_remarks}</p>
                      ) : null}
                    </div>
                  );
                })}
              </CardBody>
            </Card>
          ) : null}
          {editable ? (
            <div className="flex flex-wrap justify-end gap-3">
              {draftAt ? (
                <Button
                  type="button"
                  variant="ghost"
                  loading={discardDraft.isPending}
                  onClick={() => discardDraft.mutate()}
                >
                  {t.discardDraft}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                loading={saveDraft.isPending}
                onClick={() => {
                  submit.reset();
                  saveDraft.mutate();
                }}
              >
                {t.saveDraft}
              </Button>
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
          <CardHeader title="History" icon={History} tone="info" />
          <CardBody>
            <SubmissionTimeline events={detail.events} />
          </CardBody>
        </Card>
      </div>
    </>
  );
}
