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
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DateTile,
  EmptyState,
  ErrorState,
  FilterBar,
  IconTile,
  Pagination,
  PanelEmpty,
  PanelList,
  PanelRow,
  SelectField,
  Skeleton,
  Table,
  Td,
  Th,
  Tr,
  cx,
  type AccentTone,
} from '@educonnect/ui';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import {
  CalendarClock,
  CalendarDays,
  ClipboardPen,
  FileDown,
  MapPin,
  Megaphone,
  Newspaper,
  Paperclip,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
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
        icon={CalendarDays}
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
        <Card>
          <CardBody className="flex gap-4 pt-5">
            <DateTile value={notice.event_starts_at} />
            <dl className="grid min-w-0 flex-1 gap-3 text-sm sm:grid-cols-2">
              <EventFact icon={CalendarClock} label="When">
                {eventWhen(notice.event_starts_at, notice.event_ends_at)}
              </EventFact>
              {notice.event_venue ? (
                <EventFact icon={MapPin} label={STRINGS.events.venue}>
                  {notice.event_venue}
                </EventFact>
              ) : null}
              {notice.event_organizer ? (
                <EventFact icon={UserRound} label={STRINGS.events.organizer}>
                  {notice.event_organizer}
                </EventFact>
              ) : null}
              {notice.event_registration ? (
                <EventFact icon={ClipboardPen} label={STRINGS.events.registration}>
                  <span className="whitespace-pre-line">{notice.event_registration}</span>
                </EventFact>
              ) : null}
            </dl>
          </CardBody>
        </Card>
      ) : null}
      <Card>
        <CardBody className="pt-5">
          <div className="flex flex-col gap-3 text-[0.9375rem] leading-7 text-ink">
            {notice.body.split(/\n{2,}/).map((paragraph, index) => (
              <p key={index} className="whitespace-pre-line">
                {paragraph}
              </p>
            ))}
          </div>
          <p className="mt-5 border-t border-line/70 pt-4 text-xs text-ink-muted">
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
          <CardHeader icon={Paperclip} tone="accent" title="Attachments" />
          <CardBody>
            <AttachmentList attachments={notice.attachments} />
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

function EventFact({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-xs text-ink-muted">
        <Icon className="size-3.5" aria-hidden />
        {label}
      </dt>
      <dd className="mt-0.5 font-medium break-words text-ink">{children}</dd>
    </div>
  );
}

const KIND_LOOK: Record<AnnouncementKind, { icon: LucideIcon; tone: AccentTone }> = {
  announcement: { icon: Megaphone, tone: 'accent' },
  notice: { icon: Newspaper, tone: 'info' },
  exam_schedule: { icon: CalendarClock, tone: 'success' },
  event: { icon: CalendarDays, tone: 'brand' },
};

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
      <FilterBar>
        <SelectField
          className="max-sm:col-span-full"
          label="Show"
          placeholder="Everything"
          options={KIND_FILTERS}
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as AnnouncementKind | '');
            setPage(1);
          }}
        />
        <div
          className="flex flex-wrap gap-2 max-sm:col-span-full"
          role="group"
          aria-label="Read state"
        >
          <Button
            variant={unread ? 'secondary' : 'tonal'}
            aria-pressed={!unread}
            onClick={() => {
              setUnread(false);
              setPage(1);
            }}
          >
            All
          </Button>
          <Button
            variant={unread ? 'tonal' : 'secondary'}
            aria-pressed={unread}
            onClick={() => {
              setUnread(true);
              setPage(1);
            }}
          >
            Unread{feed.data ? ` (${feed.data.unread})` : ''}
          </Button>
        </div>
      </FilterBar>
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
          <ul className="divide-y divide-line/70">
            {feed.data.items.map((item) => {
              const { icon, tone } = KIND_LOOK[item.kind];
              return (
                <li key={item.id}>
                  <Link
                    to={`${basePath}/${item.id}`}
                    className="group flex gap-3 px-5 py-4 transition-colors hover:bg-subtle/50 focus-visible:bg-subtle/50 sm:gap-4"
                  >
                    <IconTile icon={icon} tone={tone} />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span
                          className={cx(
                            'text-[0.9375rem] break-words text-ink group-hover:underline',
                            item.is_read ? 'font-medium' : 'font-semibold',
                          )}
                        >
                          {item.title}
                        </span>
                        {!item.is_read ? <Badge tone="info">New</Badge> : null}
                        {item.priority !== 'normal' ? (
                          <Badge tone={PRIORITY_TONE[item.priority]}>
                            {item.priority === 'urgent' ? 'Urgent' : 'Important'}
                          </Badge>
                        ) : null}
                      </span>
                      <span className="text-sm break-words text-ink-muted">{item.excerpt}</span>
                      <span className="text-xs text-ink-muted">
                        {item.kind_label} ·{' '}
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
                    </span>
                  </Link>
                </li>
              );
            })}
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
        icon={CalendarDays}
        tone="accent"
        title={past ? 'All events' : 'Upcoming events'}
        actions={
          <Button variant="ghost" size="sm" onClick={() => setPast((value) => !value)}>
            {past ? 'Show upcoming only' : 'Show past events'}
          </Button>
        }
      />
      {events.isPending ? (
        <CardBody>
          <Skeleton className="h-16" />
        </CardBody>
      ) : events.isError ? (
        <CardBody>
          <ErrorState
            title="The events could not be loaded"
            message={errorMessage(events.error)}
            onRetry={() => void events.refetch()}
          />
        </CardBody>
      ) : events.data.length === 0 ? (
        <PanelEmpty>{past ? 'No events have been announced.' : 'No upcoming events.'}</PanelEmpty>
      ) : (
        <PanelList>
          {events.data.map((event) => (
            <PanelRow
              key={event.id}
              leading={<DateTile value={event.event_starts_at} />}
              title={event.title}
              to={`${basePath}/${event.id}`}
              detail={`${eventWhen(event.event_starts_at, event.event_ends_at)}${
                event.event_venue ? ` · ${event.event_venue}` : ''
              }`}
              trailing={
                event.priority !== 'normal' ? (
                  <Badge tone={PRIORITY_TONE[event.priority]}>
                    {event.priority === 'urgent' ? 'Urgent' : 'Important'}
                  </Badge>
                ) : undefined
              }
            />
          ))}
        </PanelList>
      )}
    </Card>
  );
}
