import {
  type AnnouncementKind,
  type Attachment,
  type ExamTimetable,
  type NoticeDetail,
  type SubmissionEvent,
  STRINGS,
} from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  Pagination,
  SelectField,
  Skeleton,
  Table,
  Td,
  Th,
  Tr,
  cx,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { CalendarDays, FileDown, MapPin, Megaphone, Paperclip } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  EVENT_LABEL,
  KIND_LABEL,
  PRIORITY_TONE,
  eventWhen,
  fileSize,
  noticeKeys,
} from './commsLabels';
import { timeRange } from './exams';
import { saveFile } from './fees';
import { errorMessage, formatDate, formatDateTime, roleLabel } from './format';

/** A "Download" button for a file the server serves after checking access. */
export function DownloadButton({
  label = 'Download',
  fileName,
  fetchFile,
  size = 'sm',
}: {
  label?: string;
  fileName: string;
  fetchFile(): Promise<{ blob: Blob; fileName: string | null }>;
  size?: 'sm' | 'md';
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const download = useMutation({
    mutationFn: fetchFile,
    onSuccess: ({ blob, fileName: served }) => {
      setProblem(null);
      saveFile(blob, served ?? fileName);
    },
    onError: (error) => setProblem(errorMessage(error)),
  });
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        variant="secondary"
        size={size}
        loading={download.isPending}
        leadingIcon={<FileDown className="size-4" aria-hidden />}
        onClick={() => download.mutate()}
        aria-label={`${label} ${fileName}`}
      >
        {label}
      </Button>
      {problem ? (
        <span role="alert" className="text-xs text-danger">
          {problem}
        </span>
      ) : null}
    </span>
  );
}

/** What happened to a submission, oldest first. */
export function SubmissionTimeline({ events }: { events: SubmissionEvent[] }) {
  if (events.length === 0) return <p className="text-sm text-ink-muted">Nothing yet.</p>;
  return (
    <ol className="flex flex-col gap-3" aria-label="Submission history">
      {events.map((event, index) => (
        <li key={`${event.created_at}-${index}`} className="flex gap-3 text-sm">
          <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-600" />
          <div>
            <p className="font-medium text-ink">
              {EVENT_LABEL[event.action] ?? event.action}
              <span className="font-normal text-ink-muted">
                {' '}
                · {formatDateTime(event.created_at)}
                {event.actor_name
                  ? ` · ${event.actor_name}${event.actor_role ? ` (${roleLabel(event.actor_role)})` : ''}`
                  : ''}
              </span>
            </p>
            {event.remarks ? <p className="mt-0.5 text-ink-muted">{event.remarks}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Timetable({ timetable }: { timetable: ExamTimetable }) {
  return (
    <Card>
      <CardHeader
        title={`Timetable: ${timetable.name}`}
        description={`${timetable.course_code} · ${timetable.semester_name}${
          timetable.starts_on
            ? ` · ${formatDate(timetable.starts_on)} to ${formatDate(timetable.ends_on)}`
            : ''
        }`}
      />
      {timetable.papers.length === 0 ? (
        <CardBody>
          <p className="text-sm text-ink-muted">The paper dates are not set yet.</p>
        </CardBody>
      ) : (
        <Table caption="Examination timetable">
          <thead>
            <tr>
              <Th>Date</Th>
              <Th>Time</Th>
              <Th>Subject</Th>
              <Th>Venue</Th>
            </tr>
          </thead>
          <tbody>
            {timetable.papers.map((paper) => (
              <Tr key={paper.subject_code}>
                <Td>{formatDate(paper.exam_date, 'Not set')}</Td>
                <Td>{timeRange(paper.start_time, paper.end_time) || '–'}</Td>
                <Td>
                  <span className="font-medium">{paper.subject_code}</span> {paper.subject_name}
                </Td>
                <Td>{paper.venue ?? '–'}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

/** Attachments of an announcement, each downloaded through the server. */
export function AttachmentList({
  attachments,
  onRemove,
  removing,
}: {
  attachments: Attachment[];
  onRemove?(attachment: Attachment): void;
  removing?: string | null;
}) {
  const { api } = useAuth();
  if (attachments.length === 0) return null;
  return (
    <ul className="flex flex-col divide-y divide-line" aria-label="Attachments">
      {attachments.map((attachment) => (
        <li key={attachment.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
          <Paperclip className="size-4 text-ink-muted" aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            {attachment.original_name}{' '}
            <span className="text-ink-muted">· {fileSize(attachment.size_bytes)}</span>
          </span>
          <DownloadButton
            fileName={attachment.original_name}
            fetchFile={() => api.announcements.attachmentFile(attachment.id)}
          />
          {onRemove ? (
            <Button
              variant="ghost"
              size="sm"
              loading={removing === attachment.id}
              onClick={() => onRemove(attachment)}
              aria-label={`Remove ${attachment.original_name}`}
            >
              Remove
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** The body of a notice: text, event details, timetable and attachments. */
export function NoticeContent({ notice }: { notice: NoticeDetail }) {
  return (
    <div className="flex flex-col gap-4">
      {notice.kind === 'event' && notice.event_starts_at ? (
        <Alert tone="info" title="Event">
          <span className="flex flex-col gap-1">
            <span className="inline-flex items-center gap-2">
              <CalendarDays className="size-4" aria-hidden />
              {eventWhen(notice.event_starts_at, notice.event_ends_at)}
            </span>
            {notice.event_venue ? (
              <span className="inline-flex items-center gap-2">
                <MapPin className="size-4" aria-hidden />
                {notice.event_venue}
              </span>
            ) : null}
            {notice.event_organizer ? (
              <span>
                {STRINGS.events.organizer}: {notice.event_organizer}
              </span>
            ) : null}
            {notice.event_registration ? (
              <span className="whitespace-pre-line">
                {STRINGS.events.registration}: {notice.event_registration}
              </span>
            ) : null}
          </span>
        </Alert>
      ) : null}
      <Card>
        <CardBody>
          <div className="flex flex-col gap-3 text-sm leading-6 text-ink">
            {notice.body.split(/\n{2,}/).map((paragraph, index) => (
              <p key={index} className="whitespace-pre-line">
                {paragraph}
              </p>
            ))}
          </div>
          <p className="mt-4 text-xs text-ink-muted">
            Published {formatDateTime(notice.published_at)}
            {(notice.published_by_name ?? notice.created_by_name)
              ? ` by ${notice.published_by_name ?? notice.created_by_name}`
              : ''}
            {notice.edited_at ? ` · Updated ${formatDateTime(notice.edited_at)}` : ''}
            {notice.expires_at ? ` · Shown until ${formatDateTime(notice.expires_at)}` : ''}
          </p>
        </CardBody>
      </Card>
      {notice.timetable ? <Timetable timetable={notice.timetable} /> : null}
      {notice.attachments.length > 0 ? (
        <Card>
          <CardHeader title="Attachments" />
          <CardBody>
            <AttachmentList attachments={notice.attachments} />
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

const KIND_FILTERS = (Object.keys(KIND_LABEL) as AnnouncementKind[]).map((value) => ({
  value,
  label: KIND_LABEL[value],
}));

/** Announcements addressed to the signed-in person, newest first, with filters. */
export function NoticeFeed({ basePath }: { basePath: string }) {
  const { api } = useAuth();
  const [kind, setKind] = useState<AnnouncementKind | ''>('');
  const [unread, setUnread] = useState(false);
  const [page, setPage] = useState(1);
  const query = { kind, unread, page, page_size: 20 };
  const feed = useQuery({
    queryKey: noticeKeys.feed(query),
    queryFn: ({ signal }) => api.announcements.feed(query, signal),
    placeholderData: keepPreviousData,
  });

  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
        <SelectField
          label="Show"
          placeholder="Everything"
          options={KIND_FILTERS}
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as AnnouncementKind | '');
            setPage(1);
          }}
        />
        <div className="flex gap-2" role="group" aria-label="Read state">
          <Button
            variant={unread ? 'secondary' : 'primary'}
            size="sm"
            aria-pressed={!unread}
            onClick={() => {
              setUnread(false);
              setPage(1);
            }}
          >
            All
          </Button>
          <Button
            variant={unread ? 'primary' : 'secondary'}
            size="sm"
            aria-pressed={unread}
            onClick={() => {
              setUnread(true);
              setPage(1);
            }}
          >
            Unread{feed.data ? ` (${feed.data.unread})` : ''}
          </Button>
        </div>
      </div>
      {feed.isPending ? (
        <div className="flex flex-col gap-3 p-4" aria-label="Loading notices">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : feed.isError ? (
        <div className="p-4">
          <ErrorState
            title="The notices could not be loaded"
            message={errorMessage(feed.error)}
            onRetry={() => void feed.refetch()}
          />
        </div>
      ) : feed.data.total === 0 ? (
        <EmptyState
          icon={<Megaphone className="size-5" aria-hidden />}
          title={unread ? 'You have read everything' : 'No notices yet'}
          description={
            unread
              ? 'New announcements from the college will appear here.'
              : 'Announcements, notices, examination schedules and events from the college appear here.'
          }
        />
      ) : (
        <div className={feed.isPlaceholderData ? 'opacity-60' : undefined}>
          <ul className="divide-y divide-line">
            {feed.data.items.map((item) => (
              <li key={item.id}>
                <Link
                  to={`${basePath}/${item.id}`}
                  className="flex flex-col gap-1 px-4 py-3 hover:bg-subtle/40 focus-visible:bg-subtle/40"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    {!item.is_read ? (
                      <span className="size-2 rounded-full bg-brand-600" aria-label="Unread" />
                    ) : null}
                    <span className={cx('text-sm text-ink', !item.is_read && 'font-semibold')}>
                      {item.title}
                    </span>
                    <Badge tone="info">{item.kind_label}</Badge>
                    {item.priority !== 'normal' ? (
                      <Badge tone={PRIORITY_TONE[item.priority]}>
                        {item.priority === 'urgent' ? 'Urgent' : 'Important'}
                      </Badge>
                    ) : null}
                  </span>
                  <span className="text-sm text-ink-muted">{item.excerpt}</span>
                  <span className="text-xs text-ink-muted">
                    {item.kind === 'event' && item.event_starts_at
                      ? `${eventWhen(item.event_starts_at, item.event_ends_at)}${
                          item.event_venue ? ` · ${item.event_venue}` : ''
                        } · `
                      : ''}
                    Published {formatDateTime(item.published_at)}
                    {item.attachment_count > 0
                      ? ` · ${item.attachment_count} attachment${item.attachment_count === 1 ? '' : 's'}`
                      : ''}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <Pagination
            page={feed.data.page}
            pageSize={feed.data.page_size || 20}
            total={feed.data.total}
            onPageChange={setPage}
          />
        </div>
      )}
    </Card>
  );
}

/** Upcoming (or past) events addressed to the signed-in person. */
export function EventList({ basePath }: { basePath: string }) {
  const { api } = useAuth();
  const [past, setPast] = useState(false);
  const events = useQuery({
    queryKey: noticeKeys.events(past),
    queryFn: ({ signal }) => api.announcements.events({ past }, signal),
  });
  return (
    <Card>
      <CardHeader
        title={past ? 'All events' : 'Upcoming events'}
        actions={
          <Button variant="ghost" size="sm" onClick={() => setPast((value) => !value)}>
            {past ? 'Show upcoming only' : 'Show past events'}
          </Button>
        }
      />
      <CardBody>
        {events.isPending ? (
          <Skeleton className="h-16" />
        ) : events.isError ? (
          <ErrorState
            title="The events could not be loaded"
            message={errorMessage(events.error)}
            onRetry={() => void events.refetch()}
          />
        ) : events.data.length === 0 ? (
          <p className="text-sm text-ink-muted">
            {past ? 'No events have been announced.' : 'No upcoming events.'}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {events.data.map((event) => (
              <li key={event.id} className="flex gap-3">
                <CalendarDays className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />
                <div className="text-sm">
                  <Link to={`${basePath}/${event.id}`} className="font-medium text-brand-700">
                    {event.title}
                  </Link>
                  {event.priority !== 'normal' ? (
                    <Badge tone={PRIORITY_TONE[event.priority]} className="ml-2">
                      {event.priority === 'urgent' ? 'Urgent' : 'Important'}
                    </Badge>
                  ) : null}
                  <p className="text-ink-muted">
                    {eventWhen(event.event_starts_at, event.event_ends_at)}
                    {event.event_venue ? ` · ${event.event_venue}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
