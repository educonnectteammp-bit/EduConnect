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
  messageKind,
  FILE_ACCEPT,
} from '@educonnect/screens';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardLink,
  ContentSkeleton,
  cx,
  EmptyState,
  IconTile,
  Modal,
  PanelEmpty,
  PanelList,
  PanelRow,
  SelectField,
  StatCard,
  StatGrid,
  TextField,
  FileField,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellRing,
  CircleCheck,
  CircleX,
  Clock,
  FileImage,
  FileText,
  FolderOpen,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { LoadError, PortalHeader, AddChildLink } from '../components/PortalHeader';
import { api } from '../lib/api';
import { StudentSwitcher } from '../components/StudentSwitcher';
import { useLinkedStudents } from '../lib/students';
import { useAuth } from '@educonnect/api-client/react';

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
        icon={BellRing}
        tone="info"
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
      {inbox.isPending ? (
        <CardBody>
          <ContentSkeleton label="Loading messages" />
        </CardBody>
      ) : inbox.isError ? (
        <CardBody>
          <p className="text-sm text-danger">{errorMessage(inbox.error)}</p>
        </CardBody>
      ) : inbox.data.items.length === 0 ? (
        <PanelEmpty>No messages yet.</PanelEmpty>
      ) : (
        <>
          <PanelList>
            {inbox.data.items.slice(0, 5).map((n) => (
              <PanelRow
                key={n.id}
                icon={messageKind(n).icon}
                tone={n.read_at ? 'neutral' : 'info'}
                title={n.title}
                detail={formatDateTime(n.created_at)}
                trailing={n.read_at ? undefined : <Badge tone="info">New</Badge>}
              />
            ))}
          </PanelList>
          <div className="flex flex-wrap justify-between gap-x-4 border-t border-line/70 px-5 py-1.5">
            <CardLink to="/inbox" label="Open the inbox" />
            <CardLink to="/messages" label="Message settings" />
          </div>
        </>
      )}
    </Card>
  );
}

/** Notices, events and messages for the signed-in parent or student. */
export function NoticesPage() {
  return (
    <>
      <PortalHeader
        crumbs={[{ label: 'Notices' }]}
        title="Notices"
        description="Announcements, college notices, examination schedules and events from the college."
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <NoticeFeed basePath="/notices" />
        <div className="grid gap-4 md:max-lg:grid-cols-2">
          <EventList basePath="/events" />
          <Inbox />
        </div>
      </div>
    </>
  );
}

export function NoticeDetailPage() {
  const { noticeId = '' } = useParams();
  const notice = useNotice(noticeId);
  // The same page serves /notices/<id> and /events/<id>.
  const section = useLocation().pathname.startsWith('/events/')
    ? { label: 'Events', to: '/events' }
    : { label: 'Notices', to: '/notices' };
  if (notice.isSuccess) {
    const n = notice.data;
    return (
      <>
        <PortalHeader
          crumbs={[section, { label: n.title }]}
          hero
          title={n.title}
          description={
            <span className="flex flex-wrap items-center gap-2">
              {n.kind_label}
              {n.priority !== 'normal' ? (
                <Badge tone={n.priority === 'urgent' ? 'danger' : 'warning'}>
                  {n.priority === 'urgent' ? 'Urgent' : 'Important'}
                </Badge>
              ) : null}
            </span>
          }
        />
        <div className="max-w-3xl">
          <NoticeContent notice={n} />
        </div>
      </>
    );
  }
  return (
    <>
      <PortalHeader crumbs={[section, { label: 'Notice' }]} title={section.label} />
      {notice.isPending ? (
        <ContentSkeleton label="Loading notice" />
      ) : (
        <LoadError
          title="This notice could not be opened"
          error={notice.error}
          missing="It may have expired or been withdrawn."
          retry={() => void notice.refetch()}
        />
      )}
    </>
  );
}

// ------------------------------------------------------------------ documents

/** Documents of the student (or the parent's children), with uploads for the record. */
export function DocumentsPage() {
  const { user } = useAuth();
  const students = useQuery({
    queryKey: ['portal-forms', 'overview'],
    queryFn: ({ signal }) => api.forms.portal.list({}, signal),
  });
  const linked = useLinkedStudents();
  const [chosen, setChosen] = useState('');
  const list = students.data?.students ?? [];
  const studentId = chosen || list[0]?.id || '';
  return (
    <>
      <PortalHeader
        crumbs={[{ label: 'Documents' }]}
        title="Documents"
        description="Certificates and proofs on the college record, and files sent with forms. Only you, linked family members and the college office can open them."
      />
      {students.isPending ? (
        <ContentSkeleton label="Loading" />
      ) : students.isError ? (
        <LoadError
          title="Documents could not be loaded"
          error={students.error}
          retry={() => void students.refetch()}
        />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FolderOpen className="size-5" aria-hidden />}
            title="No student linked"
            description="The college office links students to parent accounts."
            action={user?.role === 'PARENT' ? <AddChildLink /> : undefined}
          />
        </Card>
      ) : (
        <>
          <StudentSwitcher
            students={list.map((s) => linked.data?.find((l) => l.id === s.id) ?? s)}
            selected={studentId}
            onSelect={setChosen}
          />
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
  const [category, setCategory] = useState('');
  const remove = useMutation({
    mutationFn: (id: string) => api.documents.remove(id),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ['portal-documents', studentId] }),
  });
  if (docs.isPending) return <ContentSkeleton label="Loading documents" />;
  if (docs.isError) {
    return (
      <LoadError
        title="Documents could not be loaded"
        error={docs.error}
        retry={() => void docs.refetch()}
      />
    );
  }
  const all = docs.data.documents;
  const count = (status: string) => all.filter((d) => d.verification_status === status).length;
  const present = docs.data.categories.filter((c) => all.some((d) => d.category === c.value));
  const chosen = present.some((c) => c.value === category) ? category : '';
  const shown = all.filter((d) => !chosen || d.category === chosen);
  return (
    <div className="space-y-6 fresh:stagger">
      {all.length ? (
        <StatGrid columns={3}>
          <StatCard label="Verified" value={count('verified')} icon={CircleCheck} tone="success" />
          <StatCard
            label={DOCUMENT_STATUS_LABEL.pending}
            value={count('pending')}
            icon={Clock}
            tone="info"
          />
          <StatCard
            label="Rejected"
            value={count('rejected')}
            icon={CircleX}
            tone={count('rejected') ? 'danger' : 'neutral'}
          />
        </StatGrid>
      ) : null}
      <Card>
        <CardHeader
          title="On record"
          icon={FolderOpen}
          tone="success"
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
        {present.length > 1 ? (
          <div className="border-b border-line/70 px-5 pb-4 sm:max-w-80 sm:border-b-0">
            <SelectField
              label="Category"
              value={chosen}
              onChange={(e) => setCategory(e.target.value)}
              options={[{ value: '', label: 'All categories' }, ...present]}
            />
          </div>
        ) : null}
        {all.length === 0 ? (
          <EmptyState
            icon={<FolderOpen className="size-5" aria-hidden />}
            title="No documents yet"
            description="Upload certificates the college asks for, or send them with a form."
          />
        ) : (
          <ul className="divide-y divide-line/70">
            {shown.map((doc) => (
              <li key={doc.id} className="flex gap-3 px-5 py-4 text-sm sm:gap-4">
                <IconTile
                  icon={doc.mime_type?.startsWith('image/') ? FileImage : FileText}
                  tone={doc.mime_type?.startsWith('image/') ? 'brand' : 'accent'}
                />
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-3">
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium break-words text-ink">
                      {doc.title}
                      <Badge tone={DOCUMENT_STATUS_TONE[doc.verification_status]} dot>
                        {DOCUMENT_STATUS_LABEL[doc.verification_status]}
                      </Badge>
                    </p>
                    <p className="mt-1 text-xs break-words text-ink-muted">
                      {doc.category_label}
                      {doc.form_title ? ` · ${doc.form_title}` : ''} · {fileSize(doc.size_bytes)} ·{' '}
                      {formatDateTime(doc.created_at)}
                      {doc.uploaded_by_role
                        ? ` · by ${roleLabel(doc.uploaded_by_role).toLowerCase()}`
                        : ''}
                    </p>
                    {doc.verification_remarks ? (
                      <p
                        className={cx(
                          'mt-1',
                          doc.verification_status === 'rejected' ? 'text-danger' : 'text-ink-muted',
                        )}
                      >
                        {doc.verification_remarks}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <DownloadButton
                      label="Open"
                      fileName={doc.original_name}
                      fetchFile={() => api.documents.file(doc.id)}
                    />
                    {doc.can_delete ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={remove.isPending && remove.variables === doc.id}
                        disabled={remove.isPending}
                        aria-label={`Remove ${doc.title}`}
                        onClick={() => remove.mutate(doc.id)}
                      >
                        Remove
                      </Button>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {remove.error ? (
          <p role="alert" className="px-5 pb-4 text-sm text-danger">
            {errorMessage(remove.error)}
          </p>
        ) : null}
        <UploadDialog
          open={uploading}
          studentId={studentId}
          categories={docs.data.categories}
          maxMb={docs.data.upload_max_mb}
          onClose={() => setUploading(false)}
        />
      </Card>
    </div>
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
        <FileField
          accept={FILE_ACCEPT}
          id="portal-document-file"
          label="File"
          error={
            problem ??
            fieldErrors.file?.[0] ??
            (upload.error && !fieldErrors.title ? errorMessage(upload.error) : null)
          }
          onChange={setFile}
        />
      </div>
    </Modal>
  );
}
