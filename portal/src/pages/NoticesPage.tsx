import { ApiClientError, type DocumentCategory } from '@educonnect/api-client';
import {
  DOCUMENT_STATUS_LABEL,
  DOCUMENT_STATUS_TONE,
  DownloadButton,
  EventList,
  NoticeContent,
  NoticeFeed,
  errorMessage,
  fileSize,
  formatDateTime,
  roleLabel,
  useNotice,
} from '@educonnect/screens';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Modal,
  PageHeader,
  SelectField,
  Spinner,
  TextField,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, FolderOpen, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../lib/api';

function Loading({ label }: { label: string }) {
  return (
    <div className="flex justify-center py-8">
      <Spinner label={label} />
    </div>
  );
}

/** The person's messages from EduConnect (form notices, reminders, announcements). */
function Inbox() {
  const queryClient = useQueryClient();
  const inbox = useQuery({
    queryKey: ['me', 'notifications', 'inbox'],
    queryFn: ({ signal }) => api.notifications.list({ page_size: 10 }, signal),
  });
  const readAll = useMutation({
    mutationFn: () => api.notifications.markAllRead(),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['me', 'notifications'] }),
  });
  return (
    <Card>
      <CardHeader
        title="Messages"
        description={
          <>
            Form notices, reminders and announcements sent to you.{' '}
            <Link to="/messages" className="underline">
              Choose email and WhatsApp messages
            </Link>
          </>
        }
        actions={
          inbox.data && inbox.data.unread > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              loading={readAll.isPending}
              onClick={() => readAll.mutate()}
            >
              Mark all read
            </Button>
          ) : null
        }
      />
      <CardBody>
        {inbox.isPending ? (
          <Loading label="Loading messages" />
        ) : inbox.isError ? (
          <p className="text-sm text-danger">{errorMessage(inbox.error)}</p>
        ) : inbox.data.items.length === 0 ? (
          <p className="text-sm text-ink-muted">No messages yet.</p>
        ) : (
          <ul className="flex flex-col gap-3" aria-label="Messages">
            {inbox.data.items.map((n) => (
              <li key={n.id} className="flex gap-3 text-sm">
                <Bell
                  className={
                    n.read_at ? 'mt-0.5 size-4 text-ink-faint' : 'mt-0.5 size-4 text-brand-600'
                  }
                  aria-hidden
                />
                <div>
                  <p className={n.read_at ? 'text-ink' : 'font-semibold text-ink'}>{n.title}</p>
                  <p className="text-ink-muted">{n.body}</p>
                  <p className="text-xs text-ink-faint">{formatDateTime(n.created_at)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

/** Notices, events and messages for the signed-in parent or student. */
export function NoticesPage() {
  return (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Notices' }]} />
      <PageHeader
        title="Notices and events"
        description="Announcements, college notices, examination schedules and events from the college."
      />
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <NoticeFeed basePath="/notices" />
        <div className="flex flex-col gap-6">
          <EventList basePath="/notices" />
          <Inbox />
        </div>
      </div>
    </>
  );
}

export function NoticeDetailPage() {
  const { noticeId = '' } = useParams();
  const notice = useNotice(noticeId);
  return (
    <>
      <Breadcrumbs
        items={[
          { label: 'Home', to: '/' },
          { label: 'Notices', to: '/notices' },
          { label: notice.data?.title ?? 'Notice' },
        ]}
      />
      {notice.isPending ? (
        <Loading label="Loading notice" />
      ) : notice.isError ? (
        <Alert tone="danger" title="This notice could not be opened">
          {notice.error instanceof ApiClientError && notice.error.status === 404
            ? 'It may have expired or been withdrawn.'
            : errorMessage(notice.error)}
        </Alert>
      ) : (
        <>
          <PageHeader title={notice.data.title} description={notice.data.kind_label} />
          <div className="max-w-3xl">
            <NoticeContent notice={notice.data} />
          </div>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ documents

const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

/** Documents of the student (or the parent's children), with uploads for the record. */
export function DocumentsPage() {
  const students = useQuery({
    queryKey: ['portal-forms', 'overview'],
    queryFn: ({ signal }) => api.forms.portal.list({}, signal),
  });
  const [chosen, setChosen] = useState('');
  const list = students.data?.students ?? [];
  const studentId = chosen || list[0]?.id || '';
  return (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Documents' }]} />
      <PageHeader
        title="Documents"
        description="Certificates and proofs on the college record, and files sent with forms. Only you, linked family members and the college office can open them."
      />
      {students.isPending ? (
        <Loading label="Loading" />
      ) : students.isError ? (
        <Alert tone="danger" title="Documents could not be loaded">
          {errorMessage(students.error)}
        </Alert>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            title="No student linked"
            description="The college office links students to parent accounts."
          />
        </Card>
      ) : (
        <>
          {list.length > 1 ? (
            <div className="mb-4 max-w-xs">
              <SelectField
                label="Student"
                options={list.map((s) => ({ value: s.id, label: s.full_name }))}
                value={studentId}
                onChange={(e) => setChosen(e.target.value)}
              />
            </div>
          ) : null}
          <StudentDocuments key={studentId} studentId={studentId} />
        </>
      )}
    </>
  );
}

function StudentDocuments({ studentId }: { studentId: string }) {
  const queryClient = useQueryClient();
  const docs = useQuery({
    queryKey: ['portal-documents', studentId],
    queryFn: ({ signal }) => api.documents.forStudent(studentId, signal),
  });
  const [uploading, setUploading] = useState(false);
  const remove = useMutation({
    mutationFn: (id: string) => api.documents.remove(id),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ['portal-documents', studentId] }),
  });
  if (docs.isPending) return <Loading label="Loading documents" />;
  if (docs.isError) {
    return (
      <Alert tone="danger" title="Documents could not be loaded">
        {errorMessage(docs.error)}
      </Alert>
    );
  }
  return (
    <Card>
      <CardHeader
        title="On record"
        actions={
          <Button
            size="sm"
            leadingIcon={<Upload className="size-4" aria-hidden />}
            onClick={() => setUploading(true)}
          >
            Upload document
          </Button>
        }
      />
      {docs.data.documents.length === 0 ? (
        <EmptyState
          icon={<FolderOpen className="size-5" aria-hidden />}
          title="No documents yet"
          description="Upload certificates the college asks for, or send them with a form."
        />
      ) : (
        <ul className="divide-y divide-line">
          {docs.data.documents.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                  {doc.title}
                  <Badge tone={DOCUMENT_STATUS_TONE[doc.verification_status]}>
                    {DOCUMENT_STATUS_LABEL[doc.verification_status]}
                  </Badge>
                </p>
                <p className="text-ink-muted">
                  {doc.category_label}
                  {doc.form_title ? ` · ${doc.form_title}` : ''} · {fileSize(doc.size_bytes)} ·{' '}
                  {formatDateTime(doc.created_at)}
                  {doc.uploaded_by_role
                    ? ` · by ${roleLabel(doc.uploaded_by_role).toLowerCase()}`
                    : ''}
                </p>
                {doc.verification_remarks ? (
                  <p className="text-danger">{doc.verification_remarks}</p>
                ) : null}
              </div>
              <DownloadButton
                label="Open"
                fileName={doc.original_name}
                fetchFile={() => api.documents.file(doc.id)}
              />
              {doc.can_delete ? (
                <Button
                  size="sm"
                  variant="ghost"
                  loading={remove.isPending}
                  onClick={() => remove.mutate(doc.id)}
                >
                  Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {remove.error ? (
        <p className="px-4 pb-3 text-sm text-danger">{errorMessage(remove.error)}</p>
      ) : null}
      <UploadDialog
        open={uploading}
        studentId={studentId}
        categories={docs.data.categories}
        maxMb={docs.data.upload_max_mb}
        onClose={() => setUploading(false)}
      />
    </Card>
  );
}

function UploadDialog({
  open,
  studentId,
  categories,
  maxMb,
  onClose,
}: {
  open: boolean;
  studentId: string;
  categories: { value: DocumentCategory; label: string }[];
  maxMb: number;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DocumentCategory>(categories[0]?.value ?? 'other');
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: () => api.documents.upload(studentId, file as File, { title, category }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['portal-documents', studentId] });
      setFile(null);
      setTitle('');
      onClose();
    },
  });
  const fieldErrors = upload.error instanceof ApiClientError ? upload.error.fieldErrors : {};

  function send() {
    if (!file) return setProblem('Choose a file to upload.');
    if (file.size > maxMb * 1024 * 1024) return setProblem(`The file is larger than ${maxMb} MB.`);
    setProblem(null);
    upload.mutate();
  }

  return (
    <Modal
      open={open}
      title="Upload a document"
      description={`PDF, JPG or PNG, up to ${maxMb} MB. The college office verifies it.`}
      busy={upload.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={upload.isPending}>
            Cancel
          </Button>
          <Button loading={upload.isPending} onClick={send}>
            Upload document
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SelectField
          label="Type"
          options={categories}
          value={category}
          onChange={(e) => setCategory(e.target.value as DocumentCategory)}
        />
        <TextField
          label="Title"
          required
          value={title}
          error={fieldErrors.title?.[0]}
          onChange={(e) => setTitle(e.target.value)}
        />
        <div className="flex flex-col gap-1">
          <label htmlFor="portal-document-file" className="text-sm font-medium text-ink">
            File
          </label>
          <input
            id="portal-document-file"
            type="file"
            accept={ACCEPT}
            className="text-sm"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </div>
        {(problem ??
        fieldErrors.file?.[0] ??
        (upload.error && !fieldErrors.title ? errorMessage(upload.error) : null)) ? (
          <p role="alert" className="text-sm text-danger">
            {problem ?? fieldErrors.file?.[0] ?? errorMessage(upload.error)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
