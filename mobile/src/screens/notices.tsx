/** Notices and events from the college, and one notice with its files, as on the website. */
import {
  STRINGS,
  type AnnouncementKind,
  type ExamTimetable,
  type FeedItem,
  type NoticeDetail,
} from '@educonnect/api-client';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Icon } from '@/components/Icon';
import {
  Badge,
  Button,
  Card,
  CardLink,
  Cards,
  ChoicePills,
  DateTile,
  Divider,
  EmptyState,
  ErrorState,
  FilterBar,
  IconTile,
  LoadingCards,
  Page,
  PanelEmpty,
  PanelList,
  PanelRow,
  RecordRow,
  Row,
  SelectField,
  ShowMore,
  Skeleton,
  T,
  useToast,
  type IconName,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { openPrivateFile } from '@/lib/files';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';
import {
  KIND_LABEL,
  KIND_LOOK,
  eventWhen,
  fileSize,
  messageKind,
  priorityBadge,
  timeRange,
} from '@/lib/labels';
import { openPortal } from '@/lib/portal';
import { useTheme } from '@/lib/theme';
import { SearchCard, useMarkAllRead } from './inbox';

const PAGE = 20;
type Section = 'notices' | 'events';

/** A notice or event; the page says where it was opened from. */
export function openNotice(id: string, from: Section = 'notices') {
  router.push({ pathname: '/notices/[id]', params: { id, from } });
}

/** Upcoming or past events. "Past" asks the server for every event. */
function useEvents(past: boolean, category = '', search = '') {
  return useQuery({
    queryKey: ['events', past ? 'past' : 'upcoming', category, search],
    queryFn: ({ signal }) =>
      api().announcements.events(
        { past, q: search || undefined, category: category || undefined },
        signal,
      ),
  });
}

// ------------------------------------------------------------------ events (S-44..S-46)

/** A fact with a small icon before it, in an event's card. */
function Fact({ icon, strong, children }: { icon: IconName; strong?: boolean; children: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ paddingTop: 2 }}>
        <Icon name={icon} size={16} color={strong ? c.brand[700] : c['ink-muted']} />
      </View>
      <T variant={strong ? 'label' : 'muted'} style={{ flex: 1 }}>
        {children}
      </T>
    </View>
  );
}

export function EventsScreen() {
  const t = STRINGS.events;
  const { c } = useTheme();
  const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming');
  const [category, setCategory] = useState('');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const past = when === 'past';
  const q = useEvents(past, category, search);
  // "Past" asks the server for every event; show only those that have ended.
  const items = (q.data ?? []).filter(
    (e) => !past || new Date(e.event_ends_at ?? e.event_starts_at).getTime() < q.dataUpdatedAt,
  );
  return (
    <Page
      crumbs={[{ label: t.title }]}
      title={t.title}
      description={t.description}
      refreshing={q.isRefetching}
      onRefresh={() => void q.refetch()}
    >
      <View style={{ gap: 16 }}>
        <ChoicePills<'upcoming' | 'past'>
          label="Show"
          value={when}
          onChange={setWhen}
          options={[
            { value: 'upcoming', label: t.upcoming },
            { value: 'past', label: t.past },
          ]}
        />
        <SearchCard
          label={t.search}
          typed={typed}
          onType={setTyped}
          onSearch={setSearch}
          filter={
            <SelectField
              label={t.category}
              value={category}
              onChange={setCategory}
              options={[
                { value: '', label: t.allCategories },
                ...Object.entries(t.categories).map(([value, label]) => ({ value, label })),
              ]}
            />
          }
        />
      </View>
      {q.isPending ? (
        <LoadingCards label="Loading events" />
      ) : q.error ? (
        <ErrorState
          title="We couldn't load the events"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : items.length === 0 ? (
        <Card flush>
          <EmptyState
            icon="calendar-days"
            title={search || category ? t.noMatch : past ? t.noPast : t.noUpcoming}
          />
        </Card>
      ) : (
        <Cards>
          {items.map((e) => {
            const word = priorityBadge(e.priority);
            const kind = e.category ? t.categories[e.category] : undefined;
            return (
              <Card key={e.id}>
                <View style={{ flexDirection: 'row', gap: 16 }}>
                  <DateTile value={e.event_starts_at} tone={past ? 'accent' : 'brand'} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <T variant="heading" onPress={() => openNotice(e.id, 'events')}>
                      {e.title}
                    </T>
                    {!e.is_read || word || kind ? (
                      <Row style={{ gap: 6, marginTop: 6 }}>
                        {e.is_read ? null : <Badge tone="info" label="New" />}
                        {word ? <Badge {...word} /> : null}
                        {kind ? <Badge label={kind} /> : null}
                      </Row>
                    ) : null}
                  </View>
                </View>
                <View style={{ gap: 8, marginTop: 4 }}>
                  <Fact icon="calendar-clock" strong>
                    {eventWhen(e.event_starts_at, e.event_ends_at)}
                  </Fact>
                  {e.event_venue ? (
                    <Fact icon="map-pin">{`${t.venue}: ${e.event_venue}`}</Fact>
                  ) : null}
                  {e.event_organizer ? (
                    <Fact icon="user-round">{`${t.organizer}: ${e.event_organizer}`}</Fact>
                  ) : null}
                  {e.event_registration ? (
                    <Fact icon="clipboard-pen">{`${t.registration}: ${e.event_registration}`}</Fact>
                  ) : null}
                </View>
                {e.summary ? (
                  <T variant="muted" numberOfLines={3}>
                    {e.summary}
                  </T>
                ) : null}
                <Row style={{ gap: 12, marginTop: 4 }}>
                  <Button
                    label={t.details}
                    accessibilityLabel={`${t.details}: ${e.title}`}
                    variant="secondary"
                    size="sm"
                    onPress={() => openNotice(e.id, 'events')}
                  />
                  {e.attachment_count ? (
                    <Row style={{ gap: 6 }}>
                      <Icon name="paperclip" size={14} color={c['ink-muted']} />
                      <T variant="small">{t.attachments(e.attachment_count)}</T>
                    </Row>
                  ) : null}
                </Row>
              </Card>
            );
          })}
        </Cards>
      )}
    </Page>
  );
}

// ------------------------------------------------------------------ notices

/** Notices, events and messages for the signed-in person. */
export function NoticesScreen() {
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await Promise.all(
      ['notices', 'events', 'inbox'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    ).finally(() => setRefreshing(false));
  };
  return (
    <Page
      crumbs={[{ label: 'Notices' }]}
      title="Notices"
      description="Announcements, college notices, examination schedules and events from the college."
      refreshing={refreshing}
      onRefresh={() => void refresh()}
    >
      <Cards>
        <NoticeFeed />
        <EventList />
        <Messages />
      </Cards>
    </Page>
  );
}

function NoticeFeed() {
  const [kind, setKind] = useState<AnnouncementKind | ''>('');
  const [show, setShow] = useState<'all' | 'unread'>('all');
  const unread = show === 'unread';
  const q = useInfiniteQuery({
    queryKey: ['notices', kind, show],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api().announcements.feed({ kind, unread, page: pageParam, page_size: PAGE }, signal),
    getNextPageParam: (last) =>
      last.page * last.page_size < last.total ? last.page + 1 : undefined,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const count = q.data?.pages[0]?.unread;
  return (
    <Card flush>
      <FilterBar>
        <SelectField<AnnouncementKind | ''>
          label="Show"
          value={kind}
          onChange={setKind}
          options={[
            { value: '', label: 'Everything' },
            ...(Object.keys(KIND_LABEL) as AnnouncementKind[]).map((value) => ({
              value,
              label: KIND_LABEL[value],
            })),
          ]}
        />
        <ChoicePills<'all' | 'unread'>
          label="Read state"
          value={show}
          onChange={setShow}
          options={[
            { value: 'all', label: 'All' },
            { value: 'unread', label: count === undefined ? 'Unread' : `Unread (${count})` },
          ]}
        />
      </FilterBar>
      {q.isPending ? (
        <View accessibilityLabel="Loading notices" style={{ gap: 12, padding: 16 }}>
          <Skeleton height={56} />
          <Skeleton height={56} />
          <Skeleton height={56} />
        </View>
      ) : q.error ? (
        <ErrorState
          title="The notices could not be loaded"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon="megaphone"
          title={unread ? 'You have read everything' : 'No notices yet'}
          detail={
            unread
              ? 'New announcements from the college will appear here.'
              : 'Announcements, notices, examination schedules and events from the college appear here.'
          }
        />
      ) : (
        <>
          <PanelList label="Notices" tight>
            {items.map((item) => (
              <NoticeRow key={item.id} item={item} />
            ))}
          </PanelList>
          {q.hasNextPage ? (
            <ShowMore
              shown={items.length}
              total={q.data.pages[0]?.total ?? items.length}
              what="notices"
              busy={q.isFetchingNextPage}
              onPress={() => void q.fetchNextPage()}
            />
          ) : null}
        </>
      )}
    </Card>
  );
}

function NoticeRow({ item }: { item: FeedItem }) {
  const { c } = useTheme();
  const word = priorityBadge(item.priority);
  const event =
    item.kind === 'event' && item.event_starts_at
      ? `${eventWhen(item.event_starts_at, item.event_ends_at)}${
          item.event_venue ? ` · ${item.event_venue}` : ''
        } · `
      : '';
  const files = item.attachment_count
    ? ` · ${item.attachment_count} attachment${item.attachment_count === 1 ? '' : 's'}`
    : '';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => openNotice(item.id)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: 12,
        paddingHorizontal: 20,
        paddingVertical: 16,
        backgroundColor: pressed ? c.subtle : 'transparent',
      })}
    >
      <IconTile {...KIND_LOOK[item.kind]} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Row style={{ columnGap: 8, rowGap: 4 }}>
          <T
            style={{
              fontSize: 15,
              lineHeight: 22,
              fontWeight: item.is_read ? '500' : '600',
              flexShrink: 1,
            }}
          >
            {item.title}
          </T>
          {item.is_read ? null : <Badge tone="info" label="New" />}
          {word ? <Badge {...word} /> : null}
        </Row>
        <T variant="muted">{item.excerpt}</T>
        <T variant="small">
          {`${item.kind_label} · ${event}Published ${formatDateTime(item.published_at)}${files}`}
        </T>
      </View>
    </Pressable>
  );
}

function EventList() {
  const [past, setPast] = useState(false);
  const q = useEvents(past);
  return (
    <Card
      title={past ? 'All events' : 'Upcoming events'}
      icon="calendar-days"
      tone="accent"
      flush
      action={
        <Button
          label={past ? 'Show upcoming only' : 'Show past events'}
          variant="ghost"
          size="sm"
          onPress={() => setPast((value) => !value)}
        />
      }
    >
      {q.isPending ? (
        <View style={{ paddingHorizontal: 20, paddingBottom: 20 }}>
          <Skeleton height={64} />
        </View>
      ) : q.error ? (
        <ErrorState
          title="The events could not be loaded"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : q.data.length === 0 ? (
        <PanelEmpty>{past ? 'No events have been announced.' : 'No upcoming events.'}</PanelEmpty>
      ) : (
        <PanelList label="Events">
          {q.data.map((e) => {
            const word = priorityBadge(e.priority);
            return (
              <PanelRow
                key={e.id}
                leading={<DateTile value={e.event_starts_at} tone="brand" />}
                title={e.title}
                detail={`${eventWhen(e.event_starts_at, e.event_ends_at)}${
                  e.event_venue ? ` · ${e.event_venue}` : ''
                }`}
                badges={word ? <Badge {...word} /> : undefined}
                onPress={() => openNotice(e.id, 'events')}
              />
            );
          })}
        </PanelList>
      )}
    </Card>
  );
}

/** The latest messages, beside the notices. */
function Messages() {
  const { role } = useAuth();
  const q = useQuery({
    queryKey: ['inbox', 'latest'],
    queryFn: ({ signal }) => api().notifications.list({ page_size: 10 }, signal),
  });
  const readAll = useMarkAllRead();
  return (
    <Card
      title="Messages"
      icon="bell-ring"
      tone="info"
      flush
      action={
        q.data?.unread ? (
          <Button
            label="Mark all read"
            variant="ghost"
            size="sm"
            busy={readAll.isPending}
            onPress={() => readAll.mutate()}
          />
        ) : undefined
      }
    >
      {q.isPending ? (
        <View style={{ paddingHorizontal: 20, paddingBottom: 20 }}>
          <Skeleton height={64} />
        </View>
      ) : q.error ? (
        <PanelEmpty>{errorMessage(q.error)}</PanelEmpty>
      ) : q.data.items.length === 0 ? (
        <PanelEmpty>No messages yet.</PanelEmpty>
      ) : (
        <>
          <PanelList label="Messages">
            {q.data.items.slice(0, 5).map((n) => (
              <PanelRow
                key={n.id}
                leading={
                  <IconTile icon={messageKind(n).icon} tone={n.read_at ? 'neutral' : 'info'} />
                }
                title={n.title}
                detail={formatDateTime(n.created_at)}
                trailing={n.read_at ? undefined : <Badge tone="info" label="New" />}
                onPress={() => router.push({ pathname: '/inbox/[id]', params: { id: n.id } })}
              />
            ))}
          </PanelList>
          <Divider />
          <Row
            style={{
              justifyContent: 'space-between',
              columnGap: 16,
              paddingHorizontal: 20,
              paddingVertical: 6,
            }}
          >
            <CardLink label="Open the inbox" onPress={() => router.dismissTo('/inbox')} />
            {role === 'family' ? (
              <CardLink label="Message settings" external onPress={() => openPortal('/messages')} />
            ) : null}
          </Row>
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ one notice

export function NoticeScreen({ id, from }: { id: string; from?: string }) {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ['notice', id],
    queryFn: async ({ signal }) => {
      const notice = await api().announcements.read(id, signal);
      void queryClient.invalidateQueries({ queryKey: ['notices'] });
      return notice;
    },
  });
  const n = q.data;
  const word = priorityBadge(n?.priority);
  const section =
    from === 'events'
      ? { label: 'Events', href: '/events' as const }
      : { label: 'Notices', href: '/notices' as const };
  return (
    <Page
      crumbs={[section, { label: n?.title ?? 'Notice' }]}
      hero={Boolean(n)}
      title={n?.title ?? section.label}
      extra={
        n ? (
          <Row style={{ gap: 8, marginTop: 6 }}>
            <T variant="muted">{n.kind_label}</T>
            {word ? <Badge {...word} /> : null}
          </Row>
        ) : undefined
      }
      refreshing={q.isRefetching}
      onRefresh={() => void q.refetch()}
    >
      {q.isPending ? (
        <LoadingCards label="Loading notice" count={1} />
      ) : q.error || !n ? (
        <ErrorState
          title="This notice could not be opened"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : (
        <NoticeContent notice={n} />
      )}
    </Page>
  );
}

function EventFact({
  icon,
  label,
  children,
}: {
  icon: IconName;
  label: string;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <View>
      <Row style={{ gap: 6 }}>
        <Icon name={icon} size={14} color={c['ink-muted']} />
        <T variant="small">{label}</T>
      </Row>
      <T variant="label" selectable style={{ marginTop: 2 }}>
        {children}
      </T>
    </View>
  );
}

function NoticeContent({ notice }: { notice: NoticeDetail }) {
  const t = STRINGS.events;
  const author = notice.published_by_name ?? notice.created_by_name;
  return (
    <Cards>
      {notice.event_starts_at ? (
        <Card>
          <View style={{ flexDirection: 'row', gap: 16 }}>
            <DateTile value={notice.event_starts_at} />
            <View style={{ flex: 1, minWidth: 0, gap: 12 }}>
              <EventFact icon="calendar-clock" label="When">
                {eventWhen(notice.event_starts_at, notice.event_ends_at)}
              </EventFact>
              {notice.event_venue ? (
                <EventFact icon="map-pin" label={t.venue}>
                  {notice.event_venue}
                </EventFact>
              ) : null}
              {notice.event_organizer ? (
                <EventFact icon="user-round" label={t.organizer}>
                  {notice.event_organizer}
                </EventFact>
              ) : null}
              {notice.event_registration ? (
                <EventFact icon="clipboard-pen" label={t.registration}>
                  {notice.event_registration}
                </EventFact>
              ) : null}
            </View>
          </View>
        </Card>
      ) : null}
      <Card>
        {notice.body.split(/\n{2,}/).map((paragraph, i) => (
          <T key={i} selectable style={{ fontSize: 15, lineHeight: 28 }}>
            {paragraph}
          </T>
        ))}
        <View style={{ marginTop: 8, gap: 16 }}>
          <Divider />
          <T variant="small">
            {`Published ${formatDateTime(notice.published_at)}${author ? ` by ${author}` : ''}${
              notice.edited_at ? ` · Updated ${formatDateTime(notice.edited_at)}` : ''
            }${notice.expires_at ? ` · Shown until ${formatDateTime(notice.expires_at)}` : ''}`}
          </T>
        </View>
      </Card>
      {notice.timetable ? <Timetable timetable={notice.timetable} /> : null}
      {notice.attachments.length ? <Attachments notice={notice} /> : null}
    </Cards>
  );
}

function Timetable({ timetable }: { timetable: ExamTimetable }) {
  return (
    <Card
      title={`Timetable: ${timetable.name}`}
      description={`${timetable.course_code} · ${timetable.semester_name}${
        timetable.starts_on
          ? ` · ${formatDate(timetable.starts_on)} to ${formatDate(timetable.ends_on)}`
          : ''
      }`}
      icon="calendar-days"
      flush
    >
      {timetable.papers.length === 0 ? (
        <PanelEmpty>The paper dates are not set yet.</PanelEmpty>
      ) : (
        <PanelList label="Examination timetable">
          {timetable.papers.map((p) => (
            <RecordRow
              key={p.subject_code}
              title={p.exam_date ? formatDate(p.exam_date) : 'Not set'}
              rows={[
                { label: 'Time', value: timeRange(p.start_time, p.end_time) || '–' },
                {
                  label: 'Subject',
                  value: (
                    <T>
                      <T variant="label">{p.subject_code}</T> {p.subject_name}
                    </T>
                  ),
                },
                { label: 'Venue', value: p.venue ?? '–' },
              ]}
            />
          ))}
        </PanelList>
      )}
    </Card>
  );
}

function Attachments({ notice }: { notice: NoticeDetail }) {
  const { c } = useTheme();
  const toast = useToast();
  const [opening, setOpening] = useState<string | null>(null);
  const open = async (attachmentId: string, name: string) => {
    setOpening(attachmentId);
    try {
      await openPrivateFile(
        `/announcements/attachments/${encodeURIComponent(attachmentId)}/file`,
        name,
      );
    } catch (e) {
      toast(errorMessage(e), 'danger');
    } finally {
      setOpening(null);
    }
  };
  return (
    <Card title="Attachments" icon="paperclip" tone="accent" flush>
      <PanelList label="Attachments">
        {notice.attachments.map((a) => (
          <View
            key={a.id}
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 12,
              paddingHorizontal: 20,
              paddingVertical: 8,
            }}
          >
            <Icon name="paperclip" size={16} color={c['ink-muted']} />
            <T numberOfLines={1} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 100 }}>
              {a.original_name} <T variant="muted">· {fileSize(a.size_bytes)}</T>
            </T>
            <Button
              label="Download"
              accessibilityLabel={`Download ${a.original_name}`}
              icon="file-down"
              variant="secondary"
              size="sm"
              busy={opening === a.id}
              disabled={opening !== null}
              onPress={() => void open(a.id, a.original_name)}
            />
          </View>
        ))}
      </PanelList>
    </Card>
  );
}
