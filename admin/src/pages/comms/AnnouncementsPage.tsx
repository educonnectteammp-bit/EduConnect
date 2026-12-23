import type {
  AnnouncementDetail,
  AnnouncementDisplayStatus,
  AnnouncementInput,
  AnnouncementKind,
  AnnouncementOptions,
  AnnouncementPriority,
  NotifyAudience,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  AttachmentList,
  NoticeContent,
  eventWhen,
  formatDateTime,
  roleLabel,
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
  ConfirmDialog,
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
  type Tone,
  buttonStyles,
  Avatar,
  PanelEmpty,
  PanelList,
  PanelRow,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  CalendarClock,
  Megaphone,
  Paperclip,
  Pencil,
  Plus,
  Send,
  Trash2,
  Undo2,
  FileText,
  UsersRound,
  Eye,
  UserX,
  ChartColumn,
} from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { FormModal } from '../../components/FormModal';
import { AdminHeader, ListToolbar, PagedBody, QueryBlock } from '../../components/ListParts';
import { TargetPicker, type PickedTarget } from '../../components/TargetPicker';
import { PAGE_SIZE, fieldErrorsOf, problemText, useListState } from '../../lib/admin';
import {
  AUDIENCE_LABEL,
  KIND_LABEL,
  PRIORITY_TONE,
  commsKeys,
  fileProblem,
  invalidateOthers,
  toLocalInput,
} from '../../lib/comms';

const STATUS_LABEL: Record<AnnouncementDisplayStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  published: 'Published',
  expired: 'Expired',
  archived: 'Archived',
};
const STATUS_TONE: Record<AnnouncementDisplayStatus, Tone> = {
  draft: 'neutral',
  scheduled: 'info',
  published: 'success',
  expired: 'warning',
  archived: 'neutral',
};
const KINDS = (Object.keys(KIND_LABEL) as AnnouncementKind[]).map((k) => ({
  value: k,
  label: KIND_LABEL[k],
}));

/** Announcements, notices, examination schedules and events the caller wrote or manages. */
export function AnnouncementsPage() {
  const { api } = useAuth();
  const list = useListState('', ['status', 'kind']);
  const query = {
    status: (list.filters.status || undefined) as AnnouncementDisplayStatus | undefined,
    kind: (list.filters.kind || undefined) as AnnouncementKind | undefined,
    q: list.q || undefined,
    page: list.page,
    page_size: PAGE_SIZE,
  };
  const items = useQuery({
    queryKey: commsKeys.announcementList(query),
    queryFn: ({ signal }) => api.announcements.list(query, signal),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <AdminHeader
        crumbs={[{ label: 'Announcements' }]}
        title="Announcements"
        description="Write announcements, college notices, examination schedules and events, choose who reads them, and publish now or later."
        actions={
          <Link to="/announcements/new" className={buttonStyles()}>
            <Plus className="size-4" aria-hidden />
            New announcement
          </Link>
        }
      />
      <Card>
        <ListToolbar
          label="Search announcements"
          placeholder="Title"
          value={list.q}
          onSearch={list.setQuery}
        >
          <SelectField
            label="Status"
            placeholder="Any status"
            options={(Object.keys(STATUS_LABEL) as AnnouncementDisplayStatus[]).map((s) => ({
              value: s,
              label: STATUS_LABEL[s],
            }))}
            value={list.filters.status}
            onChange={(e) => list.setFilter('status', e.target.value)}
          />
          <SelectField
            label="Kind"
            placeholder="Any kind"
            options={KINDS}
            value={list.filters.kind}
            onChange={(e) => list.setFilter('kind', e.target.value)}
          />
        </ListToolbar>
        <PagedBody
          query={items}
          label="announcements"
          columns={5}
          isFiltered={list.isFiltered}
          onClear={list.clear}
          onPageChange={list.setPage}
          empty={
            <EmptyState
              icon={<Megaphone className="size-5" aria-hidden />}
              title="No announcements yet"
              description="Write one, choose the classes it is for, then publish it now or schedule it."
            />
          }
        >
          {(rows) => (
            <Table caption="Announcements">
              <thead>
                <tr>
                  <Th>Title</Th>
                  <Th>Status</Th>
                  <Th>Published</Th>
                  <Th className="text-right">Messages</Th>
                  <Th className="text-right">Reads</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <Tr key={a.id}>
                    <Td>
                      <Link
                        to={`/announcements/${a.id}`}
                        className="font-medium text-ink hover:text-brand-700 hover:underline"
                      >
                        {a.title}
                      </Link>
                      <p className="text-xs text-ink-muted">
                        {KIND_LABEL[a.kind]}
                        {a.kind === 'event' && a.event_starts_at
                          ? ` · ${eventWhen(a.event_starts_at, a.event_ends_at)}`
                          : ''}
                        {a.created_by_name ? ` · by ${a.created_by_name}` : ''}
                      </p>
                    </Td>
                    <Td>
                      <span className="flex flex-wrap gap-1">
                        <Badge tone={STATUS_TONE[a.display_status]}>
                          {STATUS_LABEL[a.display_status]}
                        </Badge>
                        {a.priority !== 'normal' ? (
                          <Badge tone={PRIORITY_TONE[a.priority]} className="capitalize">
                            {a.priority}
                          </Badge>
                        ) : null}
                      </span>
                    </Td>
                    <Td>
                      {a.status === 'scheduled'
                        ? `Scheduled for ${formatDateTime(a.publish_at)}`
                        : formatDateTime(a.published_at, '–')}
                      {a.expires_at ? (
                        <p className="text-xs text-ink-muted">
                          Until {formatDateTime(a.expires_at)}
                        </p>
                      ) : null}
                    </Td>
                    <Td className="text-right tabular-nums">{a.notification_count}</Td>
                    <Td className="text-right tabular-nums">{a.reads}</Td>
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
  body: string;
  kind: AnnouncementKind;
  priority: AnnouncementPriority;
  expires_at: string;
  event_starts_at: string;
  event_ends_at: string;
  event_venue: string;
  event_organizer: string;
  event_registration: string;
  examination_id: string;
  targets: PickedTarget[];
  audiences: NotifyAudience[];
}

function draftFrom(a?: AnnouncementDetail): Draft {
  return {
    title: a?.title ?? '',
    body: a?.body ?? '',
    kind: a?.kind ?? 'announcement',
    priority: a?.priority ?? 'normal',
    expires_at: toLocalInput(a?.expires_at),
    event_starts_at: toLocalInput(a?.event_starts_at),
    event_ends_at: toLocalInput(a?.event_ends_at),
    event_venue: a?.event_venue ?? '',
    event_organizer: a?.event_organizer ?? '',
    event_registration: a?.event_registration ?? '',
    examination_id: a?.examination_id ?? '',
    targets:
      a?.targets.map((t) => ({
        target_type: t.target_type,
        target_id: t.target_id,
        label: t.label,
      })) ?? [],
    audiences: a?.audiences ?? ['students', 'parents'],
  };
}

export function AnnouncementEditorPage() {
  const { announcementId } = useParams();
  const { api } = useAuth();
  const options = useQuery({
    queryKey: commsKeys.announcementOptions,
    queryFn: ({ signal }) => api.announcements.options(signal),
  });
  const current = useQuery({
    queryKey: commsKeys.announcement(announcementId ?? ''),
    queryFn: ({ signal }) => api.announcements.get(announcementId ?? '', signal),
    enabled: !!announcementId,
  });
  if (announcementId && !current.data) {
    return (
      <QueryBlock
        query={current}
        label="announcement"
        page={{
          title: 'Edit announcement',
          crumbs: [{ label: 'Announcements', to: '/announcements' }],
        }}
      >
        {() => null}
      </QueryBlock>
    );
  }
  return (
    <QueryBlock
      query={options}
      label="announcement choices"
      page={{
        title: announcementId ? 'Edit announcement' : 'New announcement',
        crumbs: [{ label: 'Announcements', to: '/announcements' }],
      }}
    >
      {(opts) => (
        <AnnouncementEditor key={announcementId ?? 'new'} options={opts} current={current.data} />
      )}
    </QueryBlock>
  );
}

function AnnouncementEditor({
  options,
  current,
}: {
  options: AnnouncementOptions;
  current?: AnnouncementDetail;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(current));
  const published = !!current && (current.status === 'published' || current.status === 'archived');
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const save = useMutation({
    mutationFn: () => {
      const body: AnnouncementInput = {
        title: draft.title,
        body: draft.body,
        kind: draft.kind,
        priority: draft.priority,
        expires_at: draft.expires_at || null,
        event_starts_at: draft.kind === 'event' ? draft.event_starts_at || null : null,
        event_ends_at: draft.kind === 'event' ? draft.event_ends_at || null : null,
        event_venue: draft.kind === 'event' ? draft.event_venue || null : null,
        event_organizer: draft.kind === 'event' ? draft.event_organizer || null : null,
        event_registration: draft.kind === 'event' ? draft.event_registration || null : null,
        examination_id: draft.kind === 'exam_schedule' ? draft.examination_id || null : null,
      };
      if (!published) {
        body.targets = draft.targets.map(({ target_type, target_id }) => ({
          target_type,
          target_id,
        }));
        body.audiences = draft.audiences;
      }
      return current ? api.announcements.update(current.id, body) : api.announcements.create(body);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(commsKeys.announcement(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: commsKeys.announcements });
      toast.success(
        current ? 'Announcement saved' : 'Draft saved. Publish or schedule it when it is ready.',
      );
      navigate(`/announcements/${saved.id}`);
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
          { label: 'Announcements', to: '/announcements' },
          ...(current ? [{ label: current.title, to: `/announcements/${current.id}` }] : []),
          { label: current ? 'Edit' : 'New' },
        ]}
        title={current ? `Edit: ${current.title}` : 'New announcement'}
      />
      <form noValidate onSubmit={submit} className="flex flex-col gap-6">
        {general ? (
          <Alert tone="danger" title="Not saved">
            {general}
          </Alert>
        ) : null}
        {published ? (
          <Alert tone="info" title="Already published">
            Readers see your changes straight away, marked as updated. The audience cannot change,
            and nobody is messaged again.
          </Alert>
        ) : null}
        <Card>
          <CardHeader icon={FileText} title="Content" />
          <CardBody className="flex flex-col gap-4">
            <div className="grid gap-4 md:grid-cols-3">
              <SelectField
                label="Kind"
                options={options.kinds}
                value={draft.kind}
                disabled={published}
                error={errors.kind}
                onChange={(e) => set('kind', e.target.value as AnnouncementKind)}
              />
              <SelectField
                label="Priority"
                hint="Important and urgent events get a reminder before they start."
                options={options.priorities.map((p) => ({
                  value: p,
                  label: p[0]?.toUpperCase() + p.slice(1),
                }))}
                value={draft.priority}
                error={errors.priority}
                onChange={(e) => set('priority', e.target.value as AnnouncementPriority)}
              />
              <TextField
                label="Show until"
                type="datetime-local"
                hint="Optional. Expired items are hidden and never sent."
                value={draft.expires_at}
                error={errors.expires_at}
                onChange={(e) => set('expires_at', e.target.value)}
              />
            </div>
            <TextField
              label="Title"
              required
              value={draft.title}
              error={errors.title}
              onChange={(e) => set('title', e.target.value)}
            />
            <TextAreaField
              label="Message"
              required
              rows={8}
              hint="Leave an empty line between paragraphs."
              value={draft.body}
              error={errors.body}
              onChange={(e) => set('body', e.target.value)}
            />
            {draft.kind === 'event' ? (
              <div className="grid gap-4 md:grid-cols-3">
                <TextField
                  label="Starts"
                  type="datetime-local"
                  required
                  value={draft.event_starts_at}
                  error={errors.event_starts_at}
                  onChange={(e) => set('event_starts_at', e.target.value)}
                />
                <TextField
                  label="Ends"
                  type="datetime-local"
                  value={draft.event_ends_at}
                  error={errors.event_ends_at}
                  onChange={(e) => set('event_ends_at', e.target.value)}
                />
                <TextField
                  label="Venue"
                  value={draft.event_venue}
                  error={errors.event_venue}
                  onChange={(e) => set('event_venue', e.target.value)}
                />
                <TextField
                  label="Organised by"
                  hint="Optional, for example the department or club."
                  maxLength={200}
                  value={draft.event_organizer}
                  error={errors.event_organizer}
                  onChange={(e) => set('event_organizer', e.target.value)}
                />
                <TextAreaField
                  label="Registration"
                  hint="Optional: how to register, or that no registration is needed."
                  maxLength={500}
                  rows={2}
                  value={draft.event_registration}
                  error={errors.event_registration}
                  onChange={(e) => set('event_registration', e.target.value)}
                />
              </div>
            ) : null}
            {draft.kind === 'exam_schedule' ? (
              <SelectField
                label="Examination"
                hint="Its timetable is shown with the announcement and stays up to date."
                placeholder="Choose a scheduled examination"
                options={options.examinations.map((e) => ({
                  value: e.id,
                  label: `${e.name} · ${e.course_code} semester ${e.semester_number}`,
                }))}
                value={draft.examination_id}
                disabled={published}
                error={errors.examination_id}
                onChange={(e) => set('examination_id', e.target.value)}
              />
            ) : null}
          </CardBody>
        </Card>
        <Card>
          <CardHeader icon={UsersRound} tone="info" title="Readers" />
          <CardBody className="flex flex-col gap-4">
            {published ? (
              <div className="flex flex-wrap gap-2">
                {current?.targets.map((t) => (
                  <Badge key={`${t.target_type}:${t.target_id}`} tone="info">
                    {t.label}
                  </Badge>
                ))}
              </div>
            ) : (
              <>
                <fieldset className="flex flex-wrap gap-4">
                  <legend className="mb-1 text-sm font-medium text-ink">Who in these groups</legend>
                  {options.audiences.map((a) => (
                    <CheckboxField
                      key={a}
                      label={AUDIENCE_LABEL[a] ?? a}
                      checked={draft.audiences.includes(a)}
                      onChange={(e) =>
                        set(
                          'audiences',
                          e.target.checked
                            ? [...draft.audiences, a]
                            : draft.audiences.filter((x) => x !== a),
                        )
                      }
                    />
                  ))}
                </fieldset>
                {errors.audiences ? (
                  <p role="alert" className="text-sm text-danger">
                    {errors.audiences}
                  </p>
                ) : null}
                <TargetPicker
                  options={options}
                  value={draft.targets}
                  onChange={(t) => set('targets', t)}
                  error={errors.targets}
                />
              </>
            )}
          </CardBody>
        </Card>
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => navigate(current ? `/announcements/${current.id}` : '/announcements')}
          >
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {current ? 'Save announcement' : 'Save draft'}
          </Button>
        </div>
      </form>
    </>
  );
}

// ------------------------------------------------------------------ detail

export function AnnouncementDetailPage() {
  const { announcementId = '' } = useParams();
  const { api } = useAuth();
  const detail = useQuery({
    queryKey: commsKeys.announcement(announcementId),
    queryFn: ({ signal }) => api.announcements.get(announcementId, signal),
  });
  return (
    <QueryBlock
      query={detail}
      label="announcement"
      page={{ title: 'Announcement', crumbs: [{ label: 'Announcements', to: '/announcements' }] }}
    >
      {(data) => <AnnouncementView announcement={data} />}
    </QueryBlock>
  );
}

type Dialog = 'publish' | 'schedule' | 'unschedule' | 'archive' | 'delete' | null;

function AnnouncementView({ announcement: a }: { announcement: AnnouncementDetail }) {
  const { api } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [publishAt, setPublishAt] = useState(
    toLocalInput(new Date(Date.now() + 3_600_000).toISOString()),
  );
  const [removing, setRemoving] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const refresh = (data?: AnnouncementDetail) => {
    if (data) queryClient.setQueryData(commsKeys.announcement(a.id), data);
    void invalidateOthers(queryClient, commsKeys.announcements, a.id);
  };
  const act = useMutation({
    mutationFn: async (which: Exclude<Dialog, null>) => {
      switch (which) {
        case 'publish':
          return api.announcements.publish(a.id);
        case 'schedule':
          return api.announcements.schedule(a.id, publishAt);
        case 'unschedule':
          return api.announcements.unschedule(a.id);
        case 'archive':
          return api.announcements.archive(a.id);
        case 'delete':
          await api.announcements.remove(a.id);
          return null;
      }
    },
    onSuccess: (data, which) => {
      setDialog(null);
      if (which === 'delete') {
        refresh();
        toast.success('Deleted');
        navigate('/announcements');
        return;
      }
      refresh(data ?? undefined);
      toast.success(
        which === 'publish'
          ? `Published · ${data?.notifications_sent ?? 0} people messaged`
          : which === 'schedule'
            ? `Scheduled for ${formatDateTime(data?.publish_at)}`
            : which === 'unschedule'
              ? 'Back to draft'
              : 'Archived',
      );
    },
  });
  const upload = useMutation({
    mutationFn: (file: File) => api.announcements.addAttachment(a.id, file),
    onSuccess: (data) => {
      refresh(data);
      toast.success('Attachment added');
    },
    onError: (error) => toast.error(problemText(error)),
  });
  const removeAttachment = useMutation({
    mutationFn: (id: string) => api.announcements.removeAttachment(a.id, id),
    onMutate: (id) => setRemoving(id),
    onSettled: () => setRemoving(null),
    onSuccess: (data) => refresh(data),
    onError: (error) => toast.error(problemText(error)),
  });
  const editable = a.status !== 'archived' && a.display_status !== 'expired';
  const scheduleErrors = fieldErrorsOf(act.error);
  const r = a.readership;

  return (
    <>
      <AdminHeader
        hero
        crumbs={[{ label: 'Announcements', to: '/announcements' }, { label: a.title }]}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {a.title}
            <Badge tone={STATUS_TONE[a.display_status]}>{STATUS_LABEL[a.display_status]}</Badge>
          </span>
        }
        description={`${KIND_LABEL[a.kind]}${a.created_by_name ? ` · by ${a.created_by_name}` : ''}${
          a.status === 'scheduled' ? ` · publishes ${formatDateTime(a.publish_at)}` : ''
        }`}
        actions={
          <div className="flex flex-wrap gap-2">
            {a.status === 'draft' || a.status === 'scheduled' ? (
              <Button
                leadingIcon={<Send className="size-4" aria-hidden />}
                onClick={() => setDialog('publish')}
              >
                Publish now
              </Button>
            ) : null}
            {a.status === 'draft' ? (
              <Button
                variant="secondary"
                leadingIcon={<CalendarClock className="size-4" aria-hidden />}
                onClick={() => setDialog('schedule')}
              >
                Schedule
              </Button>
            ) : null}
            {a.status === 'scheduled' ? (
              <Button
                variant="secondary"
                leadingIcon={<Undo2 className="size-4" aria-hidden />}
                onClick={() => setDialog('unschedule')}
              >
                Unschedule
              </Button>
            ) : null}
            {editable ? (
              <Link
                to={`/announcements/${a.id}/edit`}
                className={buttonStyles({ variant: 'secondary' })}
              >
                <Pencil className="size-4" aria-hidden />
                Edit
              </Link>
            ) : null}
            {a.status === 'published' ? (
              <Button
                variant="ghost"
                leadingIcon={<Archive className="size-4" aria-hidden />}
                onClick={() => setDialog('archive')}
              >
                Archive
              </Button>
            ) : null}
            {a.status === 'draft' || a.status === 'scheduled' ? (
              <Button
                variant="ghost"
                leadingIcon={<Trash2 className="size-4" aria-hidden />}
                onClick={() => setDialog('delete')}
              >
                Delete
              </Button>
            ) : null}
          </div>
        }
      />

      {a.status === 'published' ? (
        <StatGrid columns={4} className="mb-6">
          <StatCard
            label="People messaged"
            value={r.notified}
            icon={Send}
            tone="brand"
            hint={`${r.students} students · ${r.guardians} parents · ${r.staff} staff`}
          />
          <StatCard
            label="Without an account"
            value={r.without_account}
            icon={UserX}
            tone={r.without_account ? 'warning' : 'neutral'}
            hint="They can be reached by email or WhatsApp only"
          />
          <StatCard label="Opened it" value={r.reads} icon={Eye} tone="success" />
          <StatCard
            label="Read rate"
            icon={ChartColumn}
            tone="accent"
            value={
              r.with_account > 0 ? `${Math.round((r.reads_notified / r.with_account) * 100)}%` : '–'
            }
            hint="Of those messaged who can sign in"
          />
        </StatGrid>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="flex flex-col gap-6">
          <NoticeContent
            notice={{
              ...a,
              kind_label: KIND_LABEL[a.kind],
              published_at: a.published_at ?? a.created_at,
              attachments: [],
              can_manage: true,
            }}
          />
          <Card>
            <CardHeader
              icon={Paperclip}
              tone="accent"
              title="Attachments"
              description="PDF, JPG or PNG; up to 5 files."
              actions={
                editable && a.attachments.length < 5 ? (
                  <>
                    <input
                      ref={fileInput}
                      type="file"
                      accept={FILE_ACCEPT}
                      className="sr-only"
                      aria-label="Attachment file"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (!file) return;
                        const problem = fileProblem(file, 10);
                        if (problem) toast.error(problem);
                        else upload.mutate(file);
                      }}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={upload.isPending}
                      leadingIcon={<Paperclip className="size-4" aria-hidden />}
                      onClick={() => fileInput.current?.click()}
                    >
                      Add attachment
                    </Button>
                  </>
                ) : null
              }
            />
            <CardBody>
              {a.attachments.length === 0 ? (
                <p className="text-sm text-ink-muted">No attachments.</p>
              ) : (
                <AttachmentList
                  attachments={a.attachments}
                  removing={removing}
                  onRemove={editable ? (att) => removeAttachment.mutate(att.id) : undefined}
                />
              )}
            </CardBody>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader icon={UsersRound} tone="info" title="Readers" />
            <CardBody className="flex flex-col gap-2 text-sm">
              <p>
                {a.audiences.map((x) => AUDIENCE_LABEL[x] ?? x).join(', ') || 'Nobody chosen'} in:
              </p>
              <div className="flex flex-wrap gap-2">
                {a.targets.length === 0 ? (
                  <span className="text-ink-muted">No group chosen.</span>
                ) : (
                  a.targets.map((t) => (
                    <Badge key={`${t.target_type}:${t.target_id}`} tone="info">
                      {t.label}
                    </Badge>
                  ))
                )}
              </div>
            </CardBody>
          </Card>
          {a.status !== 'draft' && a.status !== 'scheduled' ? (
            <Card>
              <CardHeader icon={Eye} tone="success" title="Recently read by" />
              {r.recent_readers.length === 0 ? (
                <PanelEmpty>Nobody has opened it yet.</PanelEmpty>
              ) : (
                <PanelList>
                  {r.recent_readers.map((reader, index) => (
                    <PanelRow
                      key={`${reader.full_name}-${index}`}
                      leading={<Avatar name={reader.full_name} />}
                      title={reader.full_name}
                      detail={`${roleLabel(reader.role)} · ${formatDateTime(reader.read_at)}`}
                    />
                  ))}
                </PanelList>
              )}
            </Card>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={
          dialog === 'publish' ||
          dialog === 'unschedule' ||
          dialog === 'archive' ||
          dialog === 'delete'
        }
        title={
          dialog === 'publish'
            ? 'Publish this announcement now?'
            : dialog === 'unschedule'
              ? 'Cancel the scheduled publication?'
              : dialog === 'archive'
                ? 'Archive this announcement?'
                : 'Delete this announcement?'
        }
        confirmLabel={
          dialog === 'publish'
            ? 'Publish now'
            : dialog === 'unschedule'
              ? 'Back to draft'
              : dialog === 'archive'
                ? 'Archive'
                : 'Delete'
        }
        tone={dialog === 'delete' ? 'danger' : 'primary'}
        busy={act.isPending}
        onConfirm={() => dialog && act.mutate(dialog)}
        onCancel={() => setDialog(null)}
      >
        {dialog === 'publish'
          ? 'Everyone it is addressed to can read it at once and gets one message about it.'
          : dialog === 'archive'
            ? 'Readers no longer see it. It stays in the records.'
            : dialog === 'delete'
              ? 'It is removed. This cannot be undone.'
              : 'It stays a draft until you publish or schedule it again.'}
        {act.error && dialog !== 'schedule' ? (
          <span className="mt-2 block text-danger">{problemText(act.error)}</span>
        ) : null}
      </ConfirmDialog>

      <FormModal
        open={dialog === 'schedule'}
        title="Schedule publication"
        description="The reminder job publishes it at that time and messages the readers. Nothing is sent if it has expired by then."
        submitLabel="Schedule announcement"
        busy={act.isPending}
        error={act.error && !scheduleErrors.publish_at ? problemText(act.error) : undefined}
        onSubmit={() => act.mutate('schedule')}
        onClose={() => setDialog(null)}
      >
        <TextField
          label="Publish at"
          type="datetime-local"
          required
          value={publishAt}
          error={scheduleErrors.publish_at}
          onChange={(e) => setPublishAt(e.target.value)}
        />
      </FormModal>
    </>
  );
}
