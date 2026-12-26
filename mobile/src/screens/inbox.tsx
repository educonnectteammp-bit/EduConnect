/** The inbox: everything the college sent to this account, newest first, as on the website. */
import { STRINGS, type InboxCategory, type InboxNotification } from '@educonnect/api-client';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Icon } from '@/components/Icon';
import {
  Badge,
  Button,
  Card,
  ChoicePills,
  EmptyState,
  ErrorState,
  Field,
  IconTile,
  LoadingCards,
  Page,
  PanelList,
  Row,
  SelectField,
  ShowMore,
  T,
  alpha,
  useToast,
} from '@/components/ui';
import { api } from '@/lib/api';
import { errorMessage, formatDateTime } from '@/lib/format';
import { messageKind, priorityBadge } from '@/lib/labels';
import { appRouteFor } from '@/lib/links';
import { useTheme } from '@/lib/theme';

const PAGE = 20;
const t = STRINGS.inbox;

export function useUnreadCount() {
  return useQuery({
    queryKey: ['inbox', 'unread'],
    queryFn: async ({ signal }) =>
      (await api().notifications.list({ page_size: 1 }, signal)).unread,
    refetchInterval: 60_000,
  });
}

/** Messages are also counted and listed on the home page. */
async function refreshMessages(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['portal', 'dashboard'] });
  await queryClient.invalidateQueries({ queryKey: ['inbox'] });
}

function useMessageActions() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const onError = (e: unknown) => toast(errorMessage(e), 'danger');
  const read = useMutation({
    mutationFn: (id: string) => api().notifications.markRead(id),
    onSuccess: () => refreshMessages(queryClient),
    onError,
  });
  const archive = useMutation({
    mutationFn: ({ id, back }: { id: string; back: boolean }) =>
      back ? api().notifications.unarchive(id) : api().notifications.archive(id),
    onSuccess: async (_r, { back }) => {
      await refreshMessages(queryClient);
      toast(back ? t.unarchivedToast : t.archivedToast);
    },
    onError,
  });
  return { read, archive };
}

export function useMarkAllRead() {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: () => api().notifications.markAllRead(),
    onSuccess: async (r) => {
      await refreshMessages(queryClient);
      toast(r.updated ? `Marked ${r.updated} as read` : 'Everything was already read');
    },
    onError: (e) => toast(errorMessage(e), 'danger'),
  });
}

type InboxView = 'all' | 'unread' | 'archived';

export function InboxScreen() {
  const [view, setView] = useState<InboxView>('all');
  const [category, setCategory] = useState<InboxCategory | ''>('');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const filtered = Boolean(search || category);
  const q = useInfiniteQuery({
    queryKey: ['inbox', 'list', view, category, search],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api().notifications.list(
        {
          page: pageParam,
          page_size: PAGE,
          unread: view === 'unread',
          archived: view === 'archived',
          q: search || undefined,
          category: category || undefined,
        },
        signal,
      ),
    getNextPageParam: (last) =>
      last.page * last.page_size < last.total ? last.page + 1 : undefined,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = q.data?.pages[0]?.unread;
  const readAll = useMarkAllRead();
  const { read, archive } = useMessageActions();
  return (
    <Page
      crumbs={[{ label: t.title }]}
      title={t.title}
      description="Messages from the college about attendance, fees, results, forms and announcements."
      actions={
        <Button
          label="Mark all as read"
          variant="secondary"
          icon="check-check"
          disabled={!unread}
          busy={readAll.isPending}
          onPress={() => readAll.mutate()}
        />
      }
      refreshing={q.isRefetching && !q.isFetchingNextPage}
      onRefresh={() => void q.refetch()}
    >
      <View style={{ gap: 16 }}>
        <ChoicePills<InboxView>
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { value: 'all', label: t.all },
            { value: 'unread', label: t.unread(unread ?? null) },
            { value: 'archived', label: t.archived },
          ]}
        />
        <SearchCard
          label={t.search}
          typed={typed}
          onType={setTyped}
          onSearch={setSearch}
          filter={
            <SelectField<InboxCategory | ''>
              label={t.category}
              value={category}
              onChange={setCategory}
              options={[
                { value: '', label: t.allCategories },
                ...(Object.keys(t.categories) as InboxCategory[]).map((value) => ({
                  value,
                  label: t.categories[value],
                })),
              ]}
            />
          }
        />
      </View>
      {q.isPending ? (
        <LoadingCards label="Loading messages" />
      ) : q.error ? (
        <ErrorState
          title="We couldn't load your messages"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : items.length === 0 ? (
        <Card flush>
          <EmptyState
            icon="bell-ring"
            title={
              filtered
                ? t.noMatch
                : view === 'archived'
                  ? t.noArchived
                  : view === 'unread'
                    ? 'No unread messages'
                    : 'No messages yet'
            }
            detail="When the college sends an alert or reminder, it appears here too, even if email or WhatsApp is switched off."
          />
        </Card>
      ) : (
        <Card flush style={{ overflow: 'hidden' }}>
          <PanelList label={t.title} tight>
            {items.map((n) => (
              <MessageRow
                key={n.id}
                message={n}
                reading={read.isPending}
                archiving={archive.isPending}
                onRead={() => read.mutate(n.id)}
                onArchive={() => archive.mutate({ id: n.id, back: Boolean(n.archived_at) })}
              />
            ))}
          </PanelList>
          {q.hasNextPage ? (
            <ShowMore
              shown={items.length}
              total={q.data.pages[0]?.total ?? items.length}
              what="messages"
              busy={q.isFetchingNextPage}
              onPress={() => void q.fetchNextPage()}
            />
          ) : null}
        </Card>
      )}
    </Page>
  );
}

/** The white search card above a list: the words, a filter and the button. */
export function SearchCard({
  label,
  typed,
  onType,
  onSearch,
  filter,
}: {
  label: string;
  typed: string;
  onType(text: string): void;
  /** Also with '' as soon as the box is emptied. */
  onSearch(text: string): void;
  filter: React.ReactNode;
}) {
  return (
    <Card flush>
      <View style={{ gap: 12, padding: 16 }}>
        <Field
          label={label}
          value={typed}
          maxLength={100}
          returnKeyType="search"
          onChangeText={(text) => {
            onType(text);
            if (!text) onSearch('');
          }}
          onSubmitEditing={() => onSearch(typed.trim())}
        />
        {filter}
        <Button
          label="Search"
          variant="secondary"
          icon="search"
          block
          onPress={() => onSearch(typed.trim())}
        />
      </View>
    </Card>
  );
}

function Meta({ message: n }: { message: InboxNotification }) {
  const { c } = useTheme();
  return (
    <Row style={{ columnGap: 12, rowGap: 4 }}>
      <T variant="small">{formatDateTime(n.created_at)}</T>
      <T variant="small">{messageKind(n).label}</T>
      {n.sender ? <T variant="small">{t.from(n.sender, Boolean(n.automatic))}</T> : null}
      {n.student_name ? <T variant="small">About {n.student_name}</T> : null}
      {n.attachment_count ? (
        <Row style={{ gap: 4 }}>
          <Icon name="paperclip" size={14} color={c['ink-muted']} />
          <T variant="small">{t.attachments(n.attachment_count)}</T>
        </Row>
      ) : null}
    </Row>
  );
}

function MessageRow({
  message: n,
  reading,
  archiving,
  onRead,
  onArchive,
}: {
  message: InboxNotification;
  reading: boolean;
  archiving: boolean;
  onRead(): void;
  onArchive(): void;
}) {
  const { c } = useTheme();
  const unread = !n.read_at;
  const target = appRouteFor(n.link);
  const word = priorityBadge(n.priority);
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 16,
        backgroundColor: unread ? alpha(c['info-soft'], 0.4) : 'transparent',
      }}
    >
      <IconTile icon={messageKind(n).icon} tone={unread ? 'info' : 'neutral'} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Row style={{ columnGap: 8, rowGap: 4 }}>
          <T
            accessibilityRole="header"
            style={{
              fontSize: 15,
              lineHeight: 22,
              fontWeight: unread ? '600' : '500',
              flexShrink: 1,
            }}
          >
            {n.title}
          </T>
          {unread ? <Badge tone="info" label="New" /> : null}
          {word ? <Badge {...word} /> : null}
        </Row>
        <T variant="muted" selectable style={{ lineHeight: 24, marginTop: 4, marginBottom: 8 }}>
          {n.body}
        </T>
        <Meta message={n} />
        <Row style={{ gap: 6, marginTop: 12 }}>
          {target ? (
            <Button
              label="Open"
              accessibilityLabel={`Open: ${n.title}`}
              trailingIcon="chevron-right"
              variant="secondary"
              size="sm"
              onPress={() => {
                if (unread) onRead();
                router.push(target as Href);
              }}
            />
          ) : null}
          {unread ? (
            <Button
              label="Mark as read"
              accessibilityLabel={`Mark as read: ${n.title}`}
              icon="mail-open"
              variant="ghost"
              size="sm"
              disabled={reading}
              onPress={onRead}
            />
          ) : null}
          <Button
            label={n.archived_at ? t.unarchive : t.archive}
            accessibilityLabel={`${n.archived_at ? t.unarchive : t.archive}: ${n.title}`}
            icon={n.archived_at ? 'archive-restore' : 'archive'}
            variant="ghost"
            size="sm"
            disabled={archiving}
            onPress={onArchive}
          />
        </Row>
      </View>
    </View>
  );
}

/** Finds a message in the inbox (then the archive), first pages from the server. */
async function findMessage(id: string, signal: AbortSignal): Promise<InboxNotification | null> {
  for (const archived of [false, true]) {
    for (let page = 1; page <= 5; page++) {
      const result = await api().notifications.list({ page, page_size: 50, archived }, signal);
      const found = result.items.find((n) => n.id === id);
      if (found) return found;
      if (page * 50 >= result.total) break;
    }
  }
  return null;
}

/** One message on its own page: where a tapped phone notification and the home page lead. */
export function MessageScreen({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ['inbox', 'message', id],
    queryFn: ({ signal }) => findMessage(id, signal),
  });
  const message = q.data;
  useEffect(() => {
    if (message && !message.read_at) {
      api()
        .notifications.markRead(message.id)
        .then(() => refreshMessages(queryClient))
        .catch(() => undefined);
    }
  }, [message, queryClient]);
  const { archive } = useMessageActions();
  const target = appRouteFor(message?.link);
  const word = priorityBadge(message?.priority);
  return (
    <Page
      crumbs={[{ label: t.title, href: '/inbox' }, { label: message?.title ?? 'Message' }]}
      title={message?.title ?? 'Message'}
      extra={word ? <View style={{ marginTop: 8 }}>{<Badge {...word} />}</View> : undefined}
    >
      {q.isPending ? (
        <LoadingCards label="Loading message" count={1} />
      ) : q.error ? (
        <ErrorState
          title="We couldn't load this message"
          message={errorMessage(q.error)}
          onRetry={() => void q.refetch()}
        />
      ) : !message ? (
        <Card flush>
          <EmptyState
            icon="mail-open"
            title="Message not found"
            detail="It may be older than the messages kept in the app."
          />
        </Card>
      ) : (
        <Card>
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <IconTile icon={messageKind(message).icon} tone="info" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Meta message={message} />
            </View>
          </View>
          <T selectable style={{ fontSize: 15, lineHeight: 28 }}>
            {message.body}
          </T>
          <Row style={{ gap: 6 }}>
            {target ? (
              <Button
                label="Open"
                trailingIcon="chevron-right"
                variant="secondary"
                size="sm"
                onPress={() => router.push(target as Href)}
              />
            ) : null}
            <Button
              label={message.archived_at && !archive.isSuccess ? t.unarchive : t.archive}
              icon={message.archived_at && !archive.isSuccess ? 'archive-restore' : 'archive'}
              variant="ghost"
              size="sm"
              busy={archive.isPending}
              disabled={archive.isSuccess}
              onPress={() => archive.mutate({ id, back: Boolean(message.archived_at) })}
            />
          </Row>
        </Card>
      )}
    </Page>
  );
}
