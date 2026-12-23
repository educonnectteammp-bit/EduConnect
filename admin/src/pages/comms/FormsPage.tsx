import type {
  FieldType,
  FormDetail,
  FormFieldInput,
  FormInput,
  FormOptions,
  FormStatus,
  FormType,
  RequiredDocumentInput,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  EmptyState,
  SelectField,
  Table,
  Td,
  TextAreaField,
  TextField,
  Th,
  Tr,
  useToast,
  buttonStyles,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ClipboardList,
  Plus,
  Trash2,
  UsersRound,
  ListChecks,
  Paperclip,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AdminHeader, ListToolbar, PagedBody, QueryBlock } from '../../components/ListParts';
import { TargetPicker, type PickedTarget } from '../../components/TargetPicker';
import { PAGE_SIZE, fieldErrorsOf, problemText, useListState } from '../../lib/admin';
import {
  FIELD_TYPE_LABEL,
  FORM_STATUS_LABEL,
  FORM_STATUS_TONE,
  FORM_TYPE_LABEL,
  commsKeys,
  toLocalInput,
} from '../../lib/comms';

const STATUS_FILTERS = (['draft', 'published', 'closed', 'archived'] as FormStatus[]).map((s) => ({
  value: s,
  label: FORM_STATUS_LABEL[s],
}));

/** Forms the caller manages or whose students they teach, open ones first. */
export function FormsPage() {
  const { api, can } = useAuth();
  const list = useListState('', ['status']);
  const query = {
    status: (list.filters.status || undefined) as FormStatus | undefined,
    q: list.q || undefined,
    page: list.page,
    page_size: PAGE_SIZE,
  };
  const forms = useQuery({
    queryKey: commsKeys.formList(query),
    queryFn: ({ signal }) => api.forms.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const canManage = can('forms.manage');

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Forms' }]}
        title="Forms"
        description="Collect information and documents from students and parents, follow who has submitted, and review what they sent."
        actions={
          canManage ? (
            <Link to="/forms/new" className={buttonStyles()}>
              <Plus className="size-4" aria-hidden />
              Create form
            </Link>
          ) : null
        }
      />
      <Card>
        <ListToolbar
          label="Search forms"
          placeholder="Form title"
          value={list.q}
          onSearch={list.setQuery}
        >
          <SelectField
            label="Status"
            placeholder="Any status"
            options={STATUS_FILTERS}
            value={list.filters.status}
            onChange={(event) => list.setFilter('status', event.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={forms}
          label="forms"
          columns={5}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<ClipboardList className="size-5" aria-hidden />}
              title="No forms yet"
              description={
                canManage
                  ? 'Create a form, choose who must fill it in, then publish it.'
                  : 'Forms for your students will appear here once they are published.'
              }
            />
          }
        >
          {(items) => (
            <Table caption="Forms">
              <thead>
                <tr>
                  <Th>Form</Th>
                  <Th>Status</Th>
                  <Th>Closing date</Th>
                  <Th className="text-right">To review</Th>
                  <Th className="text-right">Incomplete</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((form) => (
                  <Tr key={form.id}>
                    <Td>
                      <Link
                        to={`/forms/${form.id}`}
                        className="font-medium text-ink hover:text-brand-700 hover:underline"
                      >
                        {form.title}
                      </Link>
                      <p className="text-xs text-ink-muted">
                        {FORM_TYPE_LABEL[form.form_type]}
                        {form.created_by_name ? ` · by ${form.created_by_name}` : ''}
                      </p>
                    </Td>
                    <Td>
                      <Badge tone={FORM_STATUS_TONE[form.status]}>
                        {FORM_STATUS_LABEL[form.status]}
                      </Badge>
                      {form.status === 'published' && !form.is_open ? (
                        <p className="mt-1 text-xs text-ink-muted">
                          Opens {formatDateTime(form.opens_at)}
                        </p>
                      ) : null}
                    </Td>
                    <Td>
                      {formatDateTime(form.due_at, 'No closing date')}
                      {form.is_overdue && form.status === 'published' ? (
                        <p className="text-xs text-warning">Past the closing date</p>
                      ) : null}
                    </Td>
                    <Td className="text-right tabular-nums">{form.to_review ?? '–'}</Td>
                    <Td className="text-right tabular-nums">
                      {form.incomplete !== undefined
                        ? `${form.incomplete} of ${form.assigned ?? 0}`
                        : '–'}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ editor

interface Draft {
  title: string;
  description: string;
  form_type: FormType;
  opens_at: string;
  due_at: string;
  allow_resubmission: boolean;
  fields: FormFieldInput[];
  documents: RequiredDocumentInput[];
  targets: PickedTarget[];
}

function draftFrom(form?: FormDetail): Draft {
  return {
    title: form?.title ?? '',
    description: form?.description ?? '',
    form_type: form?.form_type ?? 'document_upload',
    opens_at: toLocalInput(form?.opens_at),
    due_at: toLocalInput(form?.due_at),
    allow_resubmission: form?.allow_resubmission ?? true,
    fields: form?.fields.map((f) => ({ ...f })) ?? [],
    documents: form?.required_documents.map((d) => ({ ...d })) ?? [],
    targets:
      form?.targets.map((t) => ({
        target_type: t.target_type,
        target_id: t.target_id,
        label: t.label,
      })) ?? [],
  };
}

function move<T>(items: T[], index: number, delta: number): T[] {
  const next = [...items];
  const target = index + delta;
  if (target < 0 || target >= next.length) return items;
  [next[index], next[target]] = [next[target] as T, next[index] as T];
  return next;
}

/** Create a form, or edit one (questions lock once someone has submitted). */
export function FormEditorPage() {
  const { formId } = useParams();
  const { api } = useAuth();
  const options = useQuery({
    queryKey: commsKeys.formOptions,
    queryFn: ({ signal }) => api.forms.options(signal),
  });
  const form = useQuery({
    queryKey: commsKeys.form(formId ?? ''),
    queryFn: ({ signal }) => api.forms.get(formId ?? '', signal),
    enabled: !!formId,
  });
  if (formId && !form.data) {
    return (
      <QueryBlock
        query={form}
        label="form"
        page={{ title: 'Edit form', crumbs: [{ label: 'Forms', to: '/forms' }] }}
      >
        {() => null}
      </QueryBlock>
    );
  }
  return (
    <QueryBlock
      query={options}
      label="form choices"
      page={{
        title: formId ? 'Edit form' : 'Create form',
        crumbs: [{ label: 'Forms', to: '/forms' }],
      }}
    >
      {(opts) => <FormEditor key={formId ?? 'new'} options={opts} form={form.data} />}
    </QueryBlock>
  );
}

function FormEditor({ options, form }: { options: FormOptions; form?: FormDetail }) {
  const { api } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(form));
  const locked = form?.definition_locked ?? false;
  const targetsLocked = !!form && form.status !== 'draft';
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const save = useMutation({
    mutationFn: () => {
      const body: FormInput = {
        title: draft.title,
        description: draft.description || null,
        form_type: draft.form_type,
        opens_at: draft.opens_at || null,
        due_at: draft.due_at || null,
        allow_resubmission: draft.allow_resubmission,
      };
      if (!locked) {
        body.fields = draft.fields;
        body.required_documents = draft.documents;
      }
      if (!targetsLocked) {
        body.targets = draft.targets.map(({ target_type, target_id }) => ({
          target_type,
          target_id,
        }));
      }
      return form ? api.forms.update(form.id, body) : api.forms.create(body);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(commsKeys.form(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: commsKeys.forms });
      toast.success(form ? 'Form saved' : 'Draft created. Publish it when it is ready.');
      navigate(`/forms/${saved.id}`);
    },
  });
  const errors = fieldErrorsOf(save.error);
  const general = save.error && Object.keys(errors).length === 0 ? problemText(save.error) : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  return (
    <>
      <AdminHeader
        crumbs={[
          { label: 'Forms', to: '/forms' },
          ...(form ? [{ label: form.title, to: `/forms/${form.id}` }] : []),
          { label: form ? 'Edit' : 'New form' },
        ]}
        title={form ? `Edit: ${form.title}` : 'Create form'}
        description="Students and parents see the title, description, questions and documents exactly as written here."
      />
      <form noValidate onSubmit={submit} className="flex flex-col gap-6">
        {general ? (
          <Alert tone="danger" title="Not saved">
            {general}
          </Alert>
        ) : null}
        {locked ? (
          <Alert tone="info" title="Questions and documents are locked">
            Students have already submitted this form, so its questions and documents cannot change.
            You can still change the title, description and dates.
          </Alert>
        ) : null}
        <Card>
          <CardHeader icon={ClipboardList} title="About the form" />
          <CardBody className="flex flex-col gap-4">
            <TextField
              label="Title"
              required
              value={draft.title}
              error={errors.title}
              onChange={(e) => set('title', e.target.value)}
            />
            <TextAreaField
              label="Description"
              hint="What it is for and what to prepare."
              rows={3}
              value={draft.description}
              error={errors.description}
              onChange={(e) => set('description', e.target.value)}
            />
            <div className="grid gap-4 md:grid-cols-3">
              <SelectField
                label="Kind of form"
                options={options.form_types.map((t) => ({
                  value: t,
                  label: FORM_TYPE_LABEL[t] ?? t,
                }))}
                value={draft.form_type}
                error={errors.form_type}
                onChange={(e) => set('form_type', e.target.value as FormType)}
              />
              <TextField
                label="Opens"
                type="datetime-local"
                hint="Leave empty to open on publication."
                value={draft.opens_at}
                error={errors.opens_at}
                onChange={(e) => set('opens_at', e.target.value)}
              />
              <TextField
                label="Closing date"
                type="datetime-local"
                hint="Later submissions are accepted and marked late."
                value={draft.due_at}
                error={errors.due_at}
                onChange={(e) => set('due_at', e.target.value)}
              />
            </div>
            <CheckboxField
              label="Allow sending again after a correction is requested"
              checked={draft.allow_resubmission}
              onChange={(e) => set('allow_resubmission', e.target.checked)}
            />
          </CardBody>
        </Card>

        <QuestionsCard
          fields={draft.fields}
          types={options.field_types}
          disabled={locked}
          error={errors.fields}
          onChange={(fields) => set('fields', fields)}
        />
        <DocumentsCard
          documents={draft.documents}
          disabled={locked}
          error={errors.required_documents}
          onChange={(documents) => set('documents', documents)}
        />

        <Card>
          <CardHeader
            icon={UsersRound}
            tone="info"
            title="Students"
            description={
              targetsLocked
                ? 'The groups cannot change after publication. Students who join these groups later are added automatically.'
                : 'Everyone currently in the chosen groups is assigned when you publish; students who join later are added automatically.'
            }
          />
          <CardBody>
            {targetsLocked ? (
              <ul className="flex flex-wrap gap-2">
                {draft.targets.map((t) => (
                  <li key={`${t.target_type}:${t.target_id}`}>
                    <Badge tone="info">{t.label}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <TargetPicker
                options={options}
                value={draft.targets}
                onChange={(targets) => set('targets', targets)}
                error={errors.targets}
              />
            )}
          </CardBody>
        </Card>

        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => navigate(form ? `/forms/${form.id}` : '/forms')}
          >
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {form ? 'Save form' : 'Create draft'}
          </Button>
        </div>
      </form>
    </>
  );
}

function QuestionsCard({
  fields,
  types,
  disabled,
  error,
  onChange,
}: {
  fields: FormFieldInput[];
  types: FieldType[];
  disabled: boolean;
  error?: string;
  onChange(next: FormFieldInput[]): void;
}) {
  const update = (index: number, change: Partial<FormFieldInput>) =>
    onChange(fields.map((f, i) => (i === index ? { ...f, ...change } : f)));
  return (
    <Card>
      <CardHeader
        icon={ListChecks}
        tone="accent"
        title="Questions"
        description="Up to 30. A required tick box must be ticked (use it for declarations and consent)."
        actions={
          <Button
            size="sm"
            variant="secondary"
            disabled={disabled || fields.length >= 30}
            leadingIcon={<Plus className="size-4" aria-hidden />}
            onClick={() => onChange([...fields, { label: '', type: 'text', required: true }])}
          >
            Add question
          </Button>
        }
      />
      <CardBody className="flex flex-col gap-4">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {fields.length === 0 ? <p className="text-sm text-ink-muted">No questions.</p> : null}
        {fields.map((field, index) => (
          <fieldset
            key={index}
            disabled={disabled}
            className="flex flex-col gap-3 rounded-control border border-line p-3"
          >
            <legend className="px-1 text-xs font-medium text-ink-muted">
              Question {index + 1}
            </legend>
            <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
              <TextField
                label="Question"
                value={field.label}
                onChange={(e) => update(index, { label: e.target.value })}
              />
              <SelectField
                label="Answer type"
                options={types.map((t) => ({ value: t, label: FIELD_TYPE_LABEL[t] ?? t }))}
                value={field.type}
                onChange={(e) => update(index, { type: e.target.value as FieldType })}
              />
            </div>
            {field.type === 'select' || field.type === 'radio' ? (
              <TextAreaField
                label="Choices"
                hint="One per line, 2 to 30."
                rows={3}
                value={(field.options ?? []).join('\n')}
                onChange={(e) =>
                  update(index, { options: e.target.value.split('\n').map((o) => o.trimStart()) })
                }
              />
            ) : null}
            <TextField
              label="Help text"
              hint="Optional."
              value={field.help ?? ''}
              onChange={(e) => update(index, { help: e.target.value || undefined })}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CheckboxField
                label="Required"
                checked={field.required}
                onChange={(e) => update(index, { required: e.target.checked })}
              />
              <div className="flex gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move question ${index + 1} up`}
                  disabled={index === 0}
                  onClick={() => onChange(move(fields, index, -1))}
                >
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move question ${index + 1} down`}
                  disabled={index === fields.length - 1}
                  onClick={() => onChange(move(fields, index, 1))}
                >
                  <ArrowDown className="size-4" aria-hidden />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove question ${index + 1}`}
                  onClick={() => onChange(fields.filter((_, i) => i !== index))}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            </div>
          </fieldset>
        ))}
      </CardBody>
    </Card>
  );
}

function DocumentsCard({
  documents,
  disabled,
  error,
  onChange,
}: {
  documents: RequiredDocumentInput[];
  disabled: boolean;
  error?: string;
  onChange(next: RequiredDocumentInput[]): void;
}) {
  const update = (index: number, change: Partial<RequiredDocumentInput>) =>
    onChange(documents.map((d, i) => (i === index ? { ...d, ...change } : d)));
  return (
    <Card>
      <CardHeader
        icon={Paperclip}
        tone="success"
        title="Documents to attach"
        description="Each is one PDF, JPG or PNG file, up to the college's upload limit. Up to 10."
        actions={
          <Button
            size="sm"
            variant="secondary"
            disabled={disabled || documents.length >= 10}
            leadingIcon={<Plus className="size-4" aria-hidden />}
            onClick={() => onChange([...documents, { label: '', required: true }])}
          >
            Add document
          </Button>
        }
      />
      <CardBody className="flex flex-col gap-3">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {documents.length === 0 ? <p className="text-sm text-ink-muted">No documents.</p> : null}
        {documents.map((doc, index) => (
          <fieldset
            key={index}
            disabled={disabled}
            className="grid items-end gap-3 rounded-control border border-line p-3 md:grid-cols-[2fr_2fr_auto_auto]"
          >
            <legend className="px-1 text-xs font-medium text-ink-muted">
              Document {index + 1}
            </legend>
            <TextField
              label="Document"
              placeholder="e.g. Income certificate"
              value={doc.label}
              onChange={(e) => update(index, { label: e.target.value })}
            />
            <TextField
              label="Help text"
              hint="Optional."
              value={doc.help ?? ''}
              onChange={(e) => update(index, { help: e.target.value || undefined })}
            />
            <CheckboxField
              label="Required"
              checked={doc.required}
              onChange={(e) => update(index, { required: e.target.checked })}
            />
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Remove document ${index + 1}`}
              onClick={() => onChange(documents.filter((_, i) => i !== index))}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          </fieldset>
        ))}
      </CardBody>
    </Card>
  );
}
