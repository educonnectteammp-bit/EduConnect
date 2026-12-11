import type { DocumentCategory, StudentDocument } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  DownloadButton,
  NoticeContent,
  NoticeFeed,
  EventList,
  formatDateTime,
  roleLabel,
  useNotice,
} from '@educonnect/screens';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Modal,
  SelectField,
  Table,
  Td,
  TextAreaField,
  TextField,
  Th,
  Tr,
  useToast,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, FileCheck2, FolderOpen, History, Play, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, ListToolbar, PagedBody, QueryBlock } from '../../components/ListParts';
import { PAGE_SIZE, fieldErrorsOf, problemText, useListState } from '../../lib/admin';
import {
  DOCUMENT_STATUS_LABEL,
  DOCUMENT_STATUS_TONE,
  FILE_ACCEPT,
  KIND_LABEL,
  RUN_COUNT_LABEL,
  commsKeys,
  fileProblem,
  fileSize,
} from '../../lib/comms';

const CATEGORY_FILTERS: { value: DocumentCategory; label: string }[] = [
  { value: 'form_upload', label: 'Form upload' },
  { value: 'identity', label: 'Identity proof' },
  { value: 'certificate', label: 'Certificate' },
  { value: 'marksheet', label: 'Marksheet' },
  { value: 'photo', label: 'Photograph' },
  { value: 'other', label: 'Other' },
];

/** Every student document of the college, waiting ones first by default. */
export function DocumentsPage() {
  const { api } = useAuth();
  const list = useListState('', ['status', 'category']);
  const status = list.filters.status === 'all' ? '' : list.filters.status || 'pending';
  const query = {
    status: status as 'pending' | 'verified' | 'rejected' | '',
    category: list.filters.category as DocumentCategory | '',
    q: list.q || undefined,
    page: list.page,
    page_size: PAGE_SIZE,
  };
  const docs = useQuery({
    queryKey: commsKeys.documentQueue(query),
    queryFn: ({ signal }) => api.documents.queue(query, signal),
    placeholderData: keepPreviousData,
  });
  const [verifying, setVerifying] = useState<StudentDocument | null>(null);
  const [logOf, setLogOf] = useState<StudentDocument | null>(null);

  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Documents' }]}
        title="Student documents"
        description="Files uploaded with forms and to student records. Every download is checked and logged."
      />
      <Card>
        <ListToolbar
          label="Search documents"
          placeholder="Student, enrollment no. or title"
          value={list.q}
          onSearch={list.setQuery}
        >
          <SelectField
            label="Status"
            options={[
              { value: '', label: 'Waiting for verification' },
              { value: 'verified', label: 'Verified' },
              { value: 'rejected', label: 'Rejected' },
              { value: 'all', label: 'Any status' },
            ]}
            value={list.filters.status}
            onChange={(e) => list.setFilter('status', e.target.value)}
          />
          <SelectField
            label="Type"
            placeholder="Any type"
            options={CATEGORY_FILTERS}
            value={list.filters.category}
            onChange={(e) => list.setFilter('category', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={docs}
          label="documents"
          columns={5}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<FileCheck2 className="size-5" aria-hidden />}
              title="Nothing is waiting"
              description="Documents waiting for verification appear here."
            />
          }
        >
          {(items) => (
            <Table caption="Documents">
              <thead>
                <tr>
                  <Th>Document</Th>
                  <Th>Student</Th>
                  <Th>Status</Th>
                  <Th>Uploaded</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {items.map((doc) => (
                  <DocumentRow
                    key={doc.id}
                    doc={doc}
                    showStudent
                    onVerify={() => setVerifying(doc)}
                    onLog={() => setLogOf(doc)}
                  />
                ))}
              </tbody>
            </Table>
          )}
        </PagedBody>
      </Card>
      <VerifyModal doc={verifying} onClose={() => setVerifying(null)} />
      <AccessLogModal doc={logOf} onClose={() => setLogOf(null)} />
    </>
  );
}

function DocumentRow({
  doc,
  showStudent,
  onVerify,
  onLog,
  onDelete,
}: {
  doc: StudentDocument;
  showStudent?: boolean;
  onVerify?(): void;
  onLog?(): void;
  onDelete?(): void;
}) {
  const { api } = useAuth();
  return (
    <Tr>
      <Td>
        <span className="font-medium">{doc.title}</span>
        <p className="text-xs text-ink-muted">
          {doc.category_label}
          {doc.form_title ? ` · ${doc.form_title}` : ''} · {doc.original_name} ·{' '}
          {fileSize(doc.size_bytes)}
        </p>
      </Td>
      {showStudent ? (
        <Td>
          <Link to={`/students/${doc.student_id}`} className="text-brand-700 hover:underline">
            {doc.student_name}
          </Link>
          <p className="text-xs text-ink-muted">{doc.enrollment_no}</p>
        </Td>
      ) : null}
      <Td>
        <Badge tone={DOCUMENT_STATUS_TONE[doc.verification_status]}>
          {DOCUMENT_STATUS_LABEL[doc.verification_status]}
        </Badge>
        {doc.verification_remarks ? (
          <p className="mt-1 text-xs text-ink-muted">{doc.verification_remarks}</p>
        ) : null}
      </Td>
      <Td>
        {formatDateTime(doc.created_at)}
        {doc.uploaded_by_name ? (
          <p className="text-xs text-ink-muted">
            by {doc.uploaded_by_name}
            {doc.uploaded_by_role ? ` (${roleLabel(doc.uploaded_by_role)})` : ''}
          </p>
        ) : null}
      </Td>
      <Td>
        <div className="flex flex-wrap justify-end gap-2">
          <DownloadButton
            label="Open"
            fileName={doc.original_name}
            fetchFile={() => api.documents.file(doc.id)}
          />
          {doc.category === 'form_upload' && doc.assignment_id ? (
            <Link
              to={`/forms/submissions/${doc.assignment_id}`}
              className="inline-flex items-center rounded-control px-2 py-1 text-sm font-medium text-brand-700 hover:underline"
            >
              Review with form
            </Link>
          ) : onVerify && doc.verification_status === 'pending' ? (
            <Button size="sm" variant="secondary" onClick={onVerify}>
              Verify
            </Button>
          ) : null}
          {onLog ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Access log of ${doc.title}`}
              onClick={onLog}
            >
              <History className="size-4" aria-hidden />
            </Button>
          ) : null}
          {onDelete && doc.can_delete ? (
            <Button size="sm" variant="ghost" onClick={onDelete}>
              Remove
            </Button>
          ) : null}
        </div>
      </Td>
    </Tr>
  );
}

function VerifyModal({ doc, onClose }: { doc: StudentDocument | null; onClose(): void }) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<'verified' | 'rejected'>('verified');
  const [remarks, setRemarks] = useState('');
  const verify = useMutation({
    mutationFn: () =>
      api.documents.verify(doc?.id ?? '', { status, remarks: remarks.trim() || undefined }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: commsKeys.documents });
      toast.success(status === 'verified' ? 'Document verified' : 'Document rejected');
      setRemarks('');
      onClose();
    },
  });
  const errors = fieldErrorsOf(verify.error);
  return (
    <FormModal
      open={doc !== null}
      title={`Verify ${doc?.title ?? 'document'}`}
      description={doc ? `${doc.student_name} · ${doc.original_name}` : undefined}
      submitLabel={status === 'verified' ? 'Mark verified' : 'Reject document'}
      busy={verify.isPending}
      error={
        verify.error && Object.keys(errors).length === 0 ? problemText(verify.error) : undefined
      }
      onSubmit={() => verify.mutate()}
      onClose={onClose}
    >
      <SelectField
        label="Decision"
        options={[
          { value: 'verified', label: 'Verified: the document is genuine and readable' },
          { value: 'rejected', label: 'Rejected: it must be uploaded again' },
        ]}
        value={status}
        onChange={(e) => setStatus(e.target.value as 'verified' | 'rejected')}
      />
      <TextAreaField
        label="Remarks"
        hint={status === 'rejected' ? 'Required: say what is wrong.' : 'Optional.'}
        rows={3}
        value={remarks}
        error={errors.remarks}
        onChange={(e) => setRemarks(e.target.value)}
      />
    </FormModal>
  );
}

function AccessLogModal({ doc, onClose }: { doc: StudentDocument | null; onClose(): void }) {
  const { api } = useAuth();
  const log = useQuery({
    queryKey: commsKeys.accessLog(doc?.id ?? ''),
    queryFn: ({ signal }) => api.documents.accessLog(doc?.id ?? '', signal),
    enabled: doc !== null,
  });
  return (
    <Modal
      open={doc !== null}
      title="Who opened this file"
      description={doc?.title}
      size="lg"
      onClose={onClose}
    >
      <QueryBlock query={log} label="access log">
        {(entries) =>
          entries.length === 0 ? (
            <p className="text-sm text-ink-muted">No access recorded.</p>
          ) : (
            <Table caption="Access log" fit>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Who</Th>
                  <Th>Action</Th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e, index) => (
                  <Tr key={`${e.created_at}-${index}`}>
                    <Td>{formatDateTime(e.created_at)}</Td>
                    <Td>
                      {e.actor_name ?? 'Unknown'}
                      {e.actor_role ? (
                        <span className="text-ink-muted"> · {roleLabel(e.actor_role)}</span>
                      ) : null}
                    </Td>
                    <Td>
                      {e.action}{' '}
                      {e.outcome === 'denied' ? <Badge tone="danger">Refused</Badge> : null}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )
        }
      </QueryBlock>
    </Modal>
  );
}

/** The Documents section of a student's record (administrators). */
export function StudentDocumentsCard({
  studentId,
  className,
}: {
  studentId: string;
  className?: string;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const docs = useQuery({
    queryKey: commsKeys.studentDocuments(studentId),
    queryFn: ({ signal }) => api.documents.forStudent(studentId, signal),
  });
  const [uploading, setUploading] = useState(false);
  const [verifying, setVerifying] = useState<StudentDocument | null>(null);
  const [logOf, setLogOf] = useState<StudentDocument | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.documents.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: commsKeys.documents });
      toast.success('Document removed');
    },
    onError: (error) => toast.error(problemText(error)),
  });
  return (
    <Card className={className}>
      <CardHeader
        title="Documents"
        description="Certificates, identity proofs and files sent with forms."
        actions={
          docs.data ? (
            <Button
              size="sm"
              leadingIcon={<Upload className="size-4" aria-hidden />}
              onClick={() => setUploading(true)}
            >
              Upload document
            </Button>
          ) : null
        }
      />
      <QueryBlock query={docs} label="documents">
        {(data) =>
          data.documents.length === 0 ? (
            <EmptyState
              icon={<FolderOpen className="size-5" aria-hidden />}
              title="No documents"
              description="Uploaded documents appear here."
            />
          ) : (
            <Table caption="Student documents">
              <thead>
                <tr>
                  <Th>Document</Th>
                  <Th>Status</Th>
                  <Th>Uploaded</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {data.documents.map((doc) => (
                  <DocumentRow
                    key={doc.id}
                    doc={doc}
                    onVerify={data.can_verify ? () => setVerifying(doc) : undefined}
                    onLog={() => setLogOf(doc)}
                    onDelete={() => remove.mutate(doc.id)}
                  />
                ))}
              </tbody>
            </Table>
          )
        }
      </QueryBlock>
      {docs.data ? (
        <UploadModal
          open={uploading}
          studentId={studentId}
          categories={docs.data.categories}
          maxMb={docs.data.upload_max_mb}
          onClose={() => setUploading(false)}
        />
      ) : null}
      <VerifyModal doc={verifying} onClose={() => setVerifying(null)} />
      <AccessLogModal doc={logOf} onClose={() => setLogOf(null)} />
    </Card>
  );
}

function UploadModal({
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
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DocumentCategory>(categories[0]?.value ?? 'other');
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: () => api.documents.upload(studentId, file as File, { title, category }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: commsKeys.documents });
      toast.success('Document uploaded');
      setFile(null);
      setTitle('');
      onClose();
    },
  });
  const errors = fieldErrorsOf(upload.error);
  return (
    <FormModal
      open={open}
      title="Upload a document"
      description={`PDF, JPG or PNG, up to ${maxMb} MB. Documents uploaded by the office are marked verified.`}
      submitLabel="Upload document"
      busy={upload.isPending}
      error={
        upload.error && Object.keys(errors).length === 0 ? problemText(upload.error) : undefined
      }
      onSubmit={() => {
        const issue = fileProblem(file, maxMb);
        setProblem(issue);
        if (!issue) upload.mutate();
      }}
      onClose={onClose}
    >
      <SelectField
        label="Type"
        options={categories}
        value={category}
        error={errors.category}
        onChange={(e) => setCategory(e.target.value as DocumentCategory)}
      />
      <TextField
        label="Title"
        required
        value={title}
        error={errors.title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor="student-document-file" className="text-sm font-medium text-ink">
          File
        </label>
        <input
          id="student-document-file"
          type="file"
          accept={FILE_ACCEPT}
          className="text-sm"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setProblem(null);
          }}
        />
        {(problem ?? errors.file) ? (
          <p role="alert" className="text-sm text-danger">
            {problem ?? errors.file}
          </p>
        ) : null}
      </div>
    </FormModal>
  );
}

// ------------------------------------------------------------------ notices (readers)

/** Announcements addressed to the signed-in staff member, and upcoming events. */
export function NoticesPage() {
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Notices and events' }]}
        title="Notices and events"
        description="Announcements, college notices, examination schedules and events addressed to you."
      />
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <NoticeFeed basePath="/notices" />
        <EventList basePath="/notices" />
      </div>
    </>
  );
}

export function NoticeDetailPage() {
  const { noticeId = '' } = useParams();
  const notice = useNotice(noticeId);
  return (
    <QueryBlock query={notice} label="notice">
      {(data) => (
        <>
          <AdminHeader
            crumbs={[{ label: 'Notices and events', to: '/notices' }, { label: data.title }]}
            title={data.title}
            description={KIND_LABEL[data.kind]}
            actions={
              data.can_manage ? (
                <Link
                  to={`/announcements/${data.id}`}
                  className="text-sm font-medium text-brand-700 hover:underline"
                >
                  Manage this announcement
                </Link>
              ) : null
            }
          />
          <div className="max-w-3xl">
            <NoticeContent notice={data} />
          </div>
        </>
      )}
    </QueryBlock>
  );
}

// ------------------------------------------------------------------ reminder job

/** The reminder job: when it ran, what it sent, and a button to run it now. */
export function RemindersPage() {
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const runs = useQuery({
    queryKey: commsKeys.reminderRuns,
    queryFn: ({ signal }) => api.reminders.runs(signal),
  });
  const run = useMutation({
    mutationFn: () => api.reminders.run(),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: commsKeys.reminderRuns });
      const total = Object.values(result.counts).reduce((sum, n) => sum + n, 0);
      toast.success(
        total === 0 ? 'Run finished: nothing was due.' : 'Run finished. See the counts below.',
      );
    },
    onError: (error) => toast.error(problemText(error)),
  });
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Reminders' }]}
        title="Reminders and scheduled publication"
        description="The reminder job publishes scheduled announcements, adds new students to open forms, and reminds students and parents about new, incomplete, due and overdue forms and important events. It runs every 10 to 15 minutes; every message is sent once."
        actions={
          <Button
            loading={run.isPending}
            leadingIcon={<Play className="size-4" aria-hidden />}
            onClick={() => run.mutate()}
          >
            Run now
          </Button>
        }
      />
      <Card>
        <CardHeader
          title="Recent runs"
          description="Reminder timing is set in College and settings."
        />
        <QueryBlock query={runs} label="reminder runs">
          {(items) =>
            items.length === 0 ? (
              <EmptyState
                icon={<BellRing className="size-5" aria-hidden />}
                title="The job has not run yet"
                description="Runs appear here once the scheduler starts it, or when you run it now."
              />
            ) : (
              <Table caption="Reminder runs">
                <thead>
                  <tr>
                    <Th>Started</Th>
                    <Th>How</Th>
                    <Th>What it did</Th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => {
                    const done = Object.entries(r.counts ?? {}).filter(([, n]) => n > 0);
                    return (
                      <Tr key={r.id}>
                        <Td>
                          {formatDateTime(r.started_at)}
                          {!r.finished_at ? (
                            <p className="text-xs text-warning">Did not finish</p>
                          ) : null}
                        </Td>
                        <Td>
                          {r.trigger_kind === 'manual'
                            ? `By ${r.triggered_by_name ?? 'staff'}`
                            : 'Scheduled'}
                        </Td>
                        <Td>
                          {done.length === 0 ? (
                            <span className="text-ink-muted">Nothing was due</span>
                          ) : (
                            <ul className="text-sm">
                              {done.map(([key, n]) => (
                                <li key={key}>
                                  {RUN_COUNT_LABEL[key] ?? key}: {n}
                                </li>
                              ))}
                            </ul>
                          )}
                        </Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </Table>
            )
          }
        </QueryBlock>
        <CardBody>
          <p className="text-xs text-ink-muted">
            Each reminder appears in the portal at once; email and WhatsApp follow the rules under{' '}
            <Link to="/notifications/settings" className="underline">
              Notifications
            </Link>
            . SMS is not used.
          </p>
        </CardBody>
      </Card>
    </>
  );
}
