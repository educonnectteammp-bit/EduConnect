import type {
  AiKnowledgeDocument,
  AiKnowledgeStatus,
  AiSettings,
  AiSourceType,
} from '@educonnect/api-client';
import { formatDate, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CheckboxField,
  ConfirmDialog,
  ContentSkeleton,
  DescriptionList,
  DialogPresence,
  EmptyState,
  ErrorState,
  FileField,
  RadioGroup,
  SelectField,
  StatCard,
  StatGrid,
  Table,
  Td,
  TextAreaField,
  TextField,
  Th,
  type Tone,
  Tr,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  MessageCircleQuestion,
  ThumbsUp,
  ThumbsDown,
  SearchX,
  Settings2,
  ChartColumn,
  BookOpen,
} from 'lucide-react';
import { useState } from 'react';
import { FormModal } from '../../components/FormModal';
import { AdminHeader } from '../../components/ListParts';
import { fieldErrorsOf, problemText } from '../../lib/admin';
import { api } from '../../lib/api';

const aiKey = ['admin', 'ai'] as const;
const knowledgeKey = [...aiKey, 'knowledge'] as const;

const SOURCE_TYPE_LABELS: Record<AiSourceType, string> = {
  college_info: 'College information',
  calendar: 'Academic calendar',
  exam_rules: 'Examination rules',
  attendance_policy: 'Attendance policy',
  fee_policy: 'Fee policy and instructions',
  handbook: 'Student handbook',
  faq: 'FAQ',
  procedure: 'College procedure',
  course_info: 'Course and department information',
  public_document: 'Public college document',
  other: 'Other',
};

const STATUS: Record<AiKnowledgeStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  published: { label: 'Published', tone: 'success' },
  archived: { label: 'Archived', tone: 'warning' },
};

const typeOptions = Object.entries(SOURCE_TYPE_LABELS).map(([value, label]) => ({ value, label }));
const statusOptions = [
  { value: 'published', label: 'Published – EduConnect AI uses it' },
  { value: 'draft', label: 'Draft – not used yet' },
  { value: 'archived', label: 'Archived – no longer used' },
];

function isExpired(doc: AiKnowledgeDocument) {
  return doc.expires_at !== null && new Date(doc.expires_at) < new Date();
}

/** On/off and the daily limit (S-93, A-189). */
function SettingsCard({ settings }: { settings: AiSettings }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [limit, setLimit] = useState(String(settings.ai_daily_limit));
  const save = useMutation({
    mutationFn: (body: { ai_enabled?: boolean; ai_daily_limit?: number }) =>
      api.aiAdmin.updateSettings(body),
    onSuccess: (data) => {
      queryClient.setQueryData([...aiKey, 'settings'], data);
      toast.success('EduConnect AI settings saved.');
    },
  });
  const value = Number(limit);
  const bad = !/^[0-9]+$/.test(limit) || value < 1 || value > 500;
  return (
    <Card>
      <CardHeader
        icon={Settings2}
        tone="accent"
        title="Settings"
        description="Students see EduConnect AI under the menu once it is turned on."
      />
      <CardBody className="flex flex-col gap-4">
        {!settings.configured ? (
          <Alert tone="warning" title="The server is not set up for EduConnect AI yet.">
            The server needs a Groq API key and model (GROQ_API_KEY and GROQ_MODEL). Until then
            students see “EduConnect AI is temporarily unavailable”.
          </Alert>
        ) : (
          <p className="text-sm text-ink-muted">
            The server is set up{settings.model ? ` (model ${settings.model})` : ''}.
          </p>
        )}
        <CheckboxField
          label="Turn on EduConnect AI for students"
          hint="Answers are made by Groq, an outside service. Only what a question needs is sent (for example attendance percentages or fee totals), never names, emails, phone numbers or ID numbers. Mention this in the college's privacy notice."
          checked={settings.ai_enabled}
          disabled={save.isPending}
          onChange={(e) => save.mutate({ ai_enabled: e.target.checked })}
        />
        <div className="flex flex-wrap items-end gap-3">
          <TextField
            label="Questions per student per day"
            className="max-w-60"
            inputMode="numeric"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            error={bad ? 'Use 1 to 500.' : null}
          />
          <Button
            variant="secondary"
            disabled={bad || value === settings.ai_daily_limit}
            loading={save.isPending}
            onClick={() => save.mutate({ ai_daily_limit: value })}
          >
            Save limit
          </Button>
        </div>
        {save.isError ? <Alert tone="danger">{problemText(save.error)}</Alert> : null}
      </CardBody>
    </Card>
  );
}

function UsageCard() {
  const usage = useQuery({
    queryKey: [...aiKey, 'usage'],
    queryFn: ({ signal }) => api.aiAdmin.usage(30, signal),
  });
  return (
    <Card>
      <CardHeader
        icon={ChartColumn}
        tone="info"
        title="Usage in the last 30 days"
        description="Counts only: questions and answers are private to each student."
      />
      <CardBody>
        {usage.isLoading ? <ContentSkeleton label="Loading usage" /> : null}
        {usage.isError ? (
          <ErrorState
            compact
            message={problemText(usage.error)}
            onRetry={() => void usage.refetch()}
          />
        ) : null}
        {usage.data ? (
          <>
            <StatGrid columns={4}>
              {(
                [
                  [
                    'Questions answered',
                    usage.data.totals.requests,
                    MessageCircleQuestion,
                    'brand',
                  ],
                  ['Marked helpful', usage.data.answers.helpful, ThumbsUp, 'success'],
                  ['Marked not helpful', usage.data.answers.unhelpful, ThumbsDown, 'warning'],
                  [
                    'Not found in college resources',
                    usage.data.answers.not_found,
                    SearchX,
                    'accent',
                  ],
                ] as const
              ).map(([label, count, icon, tone]) => (
                <StatCard key={label} label={label} value={count} icon={icon} tone={tone} />
              ))}
            </StatGrid>
            <div className="mt-5">
              <DescriptionList
                columns={2}
                items={[
                  {
                    label: 'Refused (records, secrets, others)',
                    value: usage.data.answers.refused,
                  },
                  { label: 'Answered from the cache', value: usage.data.answers.cached },
                  { label: 'Tokens sent', value: usage.data.totals.tokens_in },
                  { label: 'Tokens received', value: usage.data.totals.tokens_out },
                ]}
              />
            </div>
            {usage.data.days.length ? (
              <Table caption="Questions per day" className="mt-4" fit>
                <thead>
                  <tr>
                    <Th>Day</Th>
                    <Th className="text-right">Questions</Th>
                    <Th className="text-right">Students</Th>
                  </tr>
                </thead>
                <tbody>
                  {usage.data.days.map((day) => (
                    <Tr key={day.day}>
                      <Td>{formatDate(day.day)}</Td>
                      <Td className="text-right">{day.requests}</Td>
                      <Td className="text-right">{day.students}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            ) : null}
          </>
        ) : null}
      </CardBody>
    </Card>
  );
}

interface SourceDraft {
  title: string;
  source_type: AiSourceType;
  status: AiKnowledgeStatus;
  expires_at: string;
  content: string;
}

const EMPTY: SourceDraft = {
  title: '',
  source_type: 'handbook',
  status: 'published',
  expires_at: '',
  content: '',
};

/** Add a source from a file or pasted text, or edit one (S-85). */
function SourceModal({
  editing,
  onClose,
}: {
  editing: AiKnowledgeDocument | 'new';
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const isNew = editing === 'new';
  const detail = useQuery({
    queryKey: [...knowledgeKey, 'detail', isNew ? null : editing.id],
    queryFn: ({ signal }) =>
      api.aiAdmin.knowledgeSource((editing as AiKnowledgeDocument).id, signal),
    enabled: !isNew,
  });
  const [draft, setDraft] = useState<SourceDraft | null>(isNew ? EMPTY : null);
  const [mode, setMode] = useState<'file' | 'text'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [tried, setTried] = useState(false);
  const current: SourceDraft | null =
    draft ??
    (detail.data
      ? {
          title: detail.data.title,
          source_type: detail.data.source_type,
          status: detail.data.status,
          expires_at: detail.data.expires_at ? detail.data.expires_at.slice(0, 16) : '',
          content: detail.data.content,
        }
      : null);
  const set = (change: Partial<SourceDraft>) => current && setDraft({ ...current, ...change });

  const save = useMutation({
    mutationFn: async () => {
      if (!current) throw new Error('not loaded');
      const fields = {
        source_type: current.source_type,
        status: current.status,
        ...(current.expires_at ? { expires_at: current.expires_at } : {}),
      };
      if (isNew && mode === 'file') {
        return api.aiAdmin.addFile(file as File, {
          ...fields,
          ...(current.title.trim() ? { title: current.title.trim() } : {}),
        });
      }
      if (isNew) {
        return api.aiAdmin.addText({ ...fields, title: current.title, content: current.content });
      }
      const original = detail.data;
      return api.aiAdmin.updateSource(editing.id, {
        title: current.title,
        source_type: current.source_type,
        status: current.status,
        expires_at: current.expires_at || null,
        ...(original && original.content !== current.content ? { content: current.content } : {}),
      });
    },
    onSuccess: (doc) => {
      void queryClient.invalidateQueries({ queryKey: knowledgeKey });
      toast.success(
        isNew ? 'Knowledge source added.' : 'Knowledge source saved.',
        `${doc.chunk_count} searchable parts.`,
      );
      onClose();
    },
  });
  const errors = fieldErrorsOf(save.error);
  const missingFile = isNew && mode === 'file' && !file;

  return (
    <FormModal
      open
      size="lg"
      title={isNew ? 'Add knowledge source' : 'Edit knowledge source'}
      description="Only published sources that have not expired are used to answer students. Never add staff-only or personal information."
      submitLabel={isNew ? 'Add source' : 'Save source'}
      busy={save.isPending}
      error={save.isError && !Object.keys(errors).length ? problemText(save.error) : null}
      onSubmit={() => {
        setTried(true);
        if (!missingFile) save.mutate();
      }}
      onClose={onClose}
    >
      {!current ? (
        <ContentSkeleton label="Loading the source" />
      ) : (
        <div className="flex flex-col gap-4">
          {isNew ? (
            <RadioGroup
              legend="How to add it"
              options={[
                { value: 'file', label: 'Upload a file' },
                { value: 'text', label: 'Paste text' },
              ]}
              value={mode}
              onChange={(choice) => setMode(choice)}
            />
          ) : null}
          <TextField
            label={isNew && mode === 'file' ? 'Title (optional: the file name is used)' : 'Title'}
            value={current.title}
            maxLength={200}
            required={!(isNew && mode === 'file')}
            onChange={(e) => set({ title: e.target.value })}
            error={errors.title}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Kind of source"
              options={typeOptions}
              value={current.source_type}
              onChange={(e) => set({ source_type: e.target.value as AiSourceType })}
              error={errors.source_type}
            />
            <SelectField
              label="Status"
              options={statusOptions}
              value={current.status}
              onChange={(e) => set({ status: e.target.value as AiKnowledgeStatus })}
              error={errors.status}
            />
          </div>
          <TextField
            label="Stop using it after (optional)"
            type="datetime-local"
            className="max-w-72"
            value={current.expires_at}
            onChange={(e) => set({ expires_at: e.target.value })}
            error={errors.expires_at}
          />
          {isNew && mode === 'file' ? (
            <FileField
              id="ai-source-file"
              label="File (PDF, TXT or Markdown, up to 5 MB)"
              accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
              hint="Scanned PDFs have no text to read: paste the text instead."
              error={errors.file ?? (tried && missingFile ? 'Choose a file to upload.' : null)}
              onChange={setFile}
            />
          ) : (
            <TextAreaField
              label="Text"
              hint="Headings on their own line help: each part is found under its heading. Editing the text re-indexes it."
              rows={12}
              value={current.content}
              onChange={(e) => set({ content: e.target.value })}
              error={errors.content}
            />
          )}
        </div>
      )}
    </FormModal>
  );
}

function KnowledgeCard() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<AiKnowledgeDocument | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AiKnowledgeDocument | null>(null);
  const list = useQuery({
    queryKey: knowledgeKey,
    queryFn: ({ signal }) => api.aiAdmin.knowledge(signal),
  });
  const reindex = useMutation({
    mutationFn: (id: string) => api.aiAdmin.reindex(id),
    onSuccess: (doc) => {
      void queryClient.invalidateQueries({ queryKey: knowledgeKey });
      toast.success('Re-indexed.', `${doc.chunk_count} searchable parts.`);
    },
    onError: (error) => toast.error(problemText(error)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.aiAdmin.deleteSource(id),
    onSuccess: () => {
      setDeleting(null);
      void queryClient.invalidateQueries({ queryKey: knowledgeKey });
      toast.success('Knowledge source deleted.');
    },
    onError: (error) => toast.error(problemText(error)),
  });
  return (
    <Card>
      <CardHeader
        icon={BookOpen}
        title="Knowledge sources"
        description="Approved college information EduConnect AI may quote: handbook, calendar, examination rules, attendance and fee policy, FAQs, procedures. Notices, events and each student's own records are read live and need no upload."
        actions={
          <Button
            leadingIcon={<Plus className="size-4" aria-hidden />}
            onClick={() => setEditing('new')}
          >
            Add source
          </Button>
        }
      />
      <CardBody>
        {list.isLoading ? <ContentSkeleton label="Loading knowledge sources" /> : null}
        {list.isError ? (
          <ErrorState
            compact
            message={problemText(list.error)}
            onRetry={() => void list.refetch()}
          />
        ) : null}
        {list.data && !list.data.documents.length ? (
          <EmptyState
            icon={<BookOpen className="size-5" aria-hidden />}
            title="No knowledge sources yet"
            description="Without them EduConnect AI still answers app questions and reads each student's own records, but says it couldn't find college rules."
          />
        ) : null}
        {list.data?.documents.length ? (
          <Table caption="Knowledge sources">
            <thead>
              <tr>
                <Th>Title</Th>
                <Th>Kind</Th>
                <Th>Status</Th>
                <Th className="text-right">Parts</Th>
                <Th>Updated</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {list.data.documents.map((doc) => (
                <Tr key={doc.id}>
                  <Td>
                    <span className="font-medium text-ink">{doc.title}</span>
                    {doc.original_name ? (
                      <span className="block text-xs text-ink-faint">{doc.original_name}</span>
                    ) : null}
                  </Td>
                  <Td>{SOURCE_TYPE_LABELS[doc.source_type]}</Td>
                  <Td>
                    {isExpired(doc) ? (
                      <Badge tone="warning">Expired</Badge>
                    ) : (
                      <Badge tone={STATUS[doc.status].tone} dot>
                        {STATUS[doc.status].label}
                      </Badge>
                    )}
                  </Td>
                  <Td className="text-right">{doc.chunk_count}</Td>
                  <Td>
                    {formatDateTime(doc.updated_at)}
                    {doc.updated_by_name ? (
                      <span className="block text-xs text-ink-faint">{doc.updated_by_name}</span>
                    ) : null}
                  </Td>
                  <Td className="text-right whitespace-nowrap">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(doc)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={reindex.isPending && reindex.variables === doc.id}
                      onClick={() => reindex.mutate(doc.id)}
                    >
                      Re-index
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleting(doc)}>
                      Delete
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : null}
      </CardBody>
      <DialogPresence>
        {editing ? (
          <SourceModal
            key={editing === 'new' ? 'new' : editing.id}
            editing={editing}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </DialogPresence>
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete “${deleting?.title ?? ''}”?`}
        confirmLabel="Delete source"
        tone="danger"
        busy={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onCancel={() => setDeleting(null)}
      >
        EduConnect AI stops using it at once.
      </ConfirmDialog>
    </Card>
  );
}

/** EduConnect AI for college admins (S-85, S-93). */
export function AiAdminPage() {
  const settings = useQuery({
    queryKey: [...aiKey, 'settings'],
    queryFn: ({ signal }) => api.aiAdmin.settings(signal),
  });
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'EduConnect AI' }]}
        title="EduConnect AI"
        description="The student assistant: what it may quote, whether it is on, and how much it is used."
      />
      <div className="flex flex-col gap-6">
        {settings.isLoading ? <ContentSkeleton label="Loading settings" /> : null}
        {settings.isError ? (
          <ErrorState
            title="The settings could not be loaded"
            message={problemText(settings.error)}
            onRetry={() => void settings.refetch()}
          />
        ) : null}
        {settings.data ? (
          <SettingsCard key={settings.data.ai_daily_limit} settings={settings.data} />
        ) : null}
        <KnowledgeCard />
        <UsageCard />
      </div>
    </>
  );
}
