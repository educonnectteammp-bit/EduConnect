/** Screens every mobile role has: inbox, notices, documents, forms, receipts. */
import {
  STRINGS,
  type FormDisplayStatus,
  type InboxCategory,
  type InboxNotification,
  type PortalFormItem,
} from '@educonnect/api-client';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Header,
  ListRow,
  LoadingCards,
  Row,
  Screen,
  Segmented,
  StatusNote,
  T,
  useToast,
  type Tone,
} from '@/components/ui';
import { api } from '@/lib/api';
import { config } from '@/lib/config';
import { openPrivateFile } from '@/lib/files';
import { appRouteFor } from '@/lib/links';
import { errorMessage, formatDate, formatDateTime, sentence } from '@/lib/format';
import { useStudent } from '@/lib/student';
import { Chips, StudentPicker } from './family';

const PAGE = 20;
const PRIORITY: Record<string, Tone> = { urgent: 'danger', important: 'warning' };

// ------------------------------------------------------------------ inbox

export function useUnreadCount() {
  return useQuery({
    queryKey: ['inbox', 'unread'],
    queryFn: async ({ signal }) =>
      (await api().notifications.list({ page_size: 1 }, signal)).unread,
    refetchInterval: 60_000,
  });
}

type InboxView = 'all' | 'unread' | 'archived';

/** The spec's category for a message (A-202); older servers send only the stored one. */
function inboxCategoryLabel(n: InboxNotification): string {
  return n.inbox_category ? STRINGS.inbox.categories[n.inbox_category] : sentence(n.category);
}

export function InboxScreen() {
  const t = STRINGS.inbox;
  const queryClient = useQueryClient();
  const toast = useToast();
  const [view, setView] = useState<InboxView>('all');
  const [category, setCategory] = useState<InboxCategory | 'any'>('any');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const filtered = Boolean(search || category !== 'any');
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
          category: category === 'any' ? undefined : category,
        },
        signal,
      ),
    getNextPageParam: (last) =>
      last.page * last.page_size < last.total ? last.page + 1 : undefined,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = q.data?.pages[0]?.unread ?? 0;
  const readAll = useMutation({
    mutationFn: () => api().notifications.markAllRead(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['inbox'] });
      toast('All messages marked as read');
    },
    onError: (e) => toast(errorMessage(e), 'danger'),
  });
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Header title={t.title} subtitle={unread ? `${unread} unread` : 'All caught up'} />
      <Segmented
        label="Show"
        value={view}
        onChange={(v) => setView(v as InboxView)}
        options={[
          { value: 'all', label: 'All' },
          { value: 'unread', label: t.unread(null) },
          { value: 'archived', label: t.archived },
        ]}
      />
      <Field
        label={t.search}
        value={typed}
        maxLength={100}
        returnKeyType="search"
        onChangeText={(text) => {
          setTyped(text);
          if (!text) setSearch('');
        }}
        onSubmitEditing={() => setSearch(typed.trim())}
      />
      <Chips
        label={t.category}
        value={category}
        onChange={(v) => setCategory(v as InboxCategory | 'any')}
        options={[
          { value: 'any', label: t.allCategories },
          ...(Object.keys(t.categories) as InboxCategory[]).map((value) => ({
            value,
            label: t.categories[value],
          })),
        ]}
      />
      {view === 'archived' ? null : (
        <Button
          label="Mark all read"
          variant="secondary"
          icon="checkmark-done-outline"
          disabled={!unread}
          busy={readAll.isPending}
          onPress={() => readAll.mutate()}
        />
      )}
      {q.isPending ? (
        <LoadingCards label="Loading messages" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="mail-open-outline"
          title={
            filtered
              ? t.noMatch
              : view === 'archived'
                ? t.noArchived
                : view === 'unread'
                  ? 'No unread messages'
                  : 'No messages yet'
          }
          detail="Messages from the college about attendance, fees, results and forms appear here."
        />
      ) : (
        <Card>
          {items.map((n) => (
            <ListRow
              key={n.id}
              unread={!n.read_at}
              title={n.title}
              subtitle={`${formatDateTime(n.created_at)} · ${inboxCategoryLabel(n)}${
                n.student_name ? ` · ${n.student_name}` : ''
              }`}
              right={
                PRIORITY[n.priority] ? (
                  <Badge label={sentence(n.priority)} tone={PRIORITY[n.priority]} />
                ) : null
              }
              onPress={() => router.push({ pathname: '/inbox/[id]', params: { id: n.id } })}
            />
          ))}
          {q.hasNextPage ? (
            <Button
              label="Load more"
              variant="ghost"
              busy={q.isFetchingNextPage}
              onPress={() => void q.fetchNextPage()}
            />
          ) : null}
        </Card>
      )}
    </Screen>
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

export function MessageScreen({ id }: { id: string }) {
  const t = STRINGS.inbox;
  const queryClient = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['inbox', 'message', id],
    queryFn: ({ signal }) => findMessage(id, signal),
  });
  const message = q.data;
  useEffect(() => {
    if (message && !message.read_at) {
      api()
        .notifications.markRead(message.id)
        .then(() => queryClient.invalidateQueries({ queryKey: ['inbox'] }))
        .catch(() => undefined);
    }
  }, [message, queryClient]);
  const archive = useMutation({
    mutationFn: (back: boolean) =>
      back ? api().notifications.unarchive(id) : api().notifications.archive(id),
    onSuccess: async (_r, back) => {
      await queryClient.invalidateQueries({ queryKey: ['inbox'] });
      toast(back ? t.unarchivedToast : t.archivedToast);
    },
    onError: (e) => toast(errorMessage(e), 'danger'),
  });
  const target = appRouteFor(message?.link);
  return (
    <Screen edges={[]}>
      {q.isPending ? (
        <LoadingCards label="Loading message" count={1} />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : !message ? (
        <EmptyState
          title="Message not found"
          detail="It may be older than the messages kept in the app."
        />
      ) : (
        <>
          <Header title={message.title} subtitle={formatDateTime(message.created_at)} />
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            <Badge label={inboxCategoryLabel(message)} tone="brand" />
            {PRIORITY[message.priority] ? (
              <Badge label={sentence(message.priority)} tone={PRIORITY[message.priority]} />
            ) : null}
            {message.student_name ? <Badge label={message.student_name} /> : null}
          </Row>
          {message.sender ? (
            <T variant="muted">{t.from(message.sender, Boolean(message.automatic))}</T>
          ) : null}
          <Card>
            <T variant="body" selectable>
              {message.body}
            </T>
          </Card>
          {message.attachment_count ? (
            <T variant="muted">{`${t.attachments(message.attachment_count)} – tap Open`}</T>
          ) : null}
          {target ? (
            <Button
              label="Open"
              icon="arrow-forward"
              onPress={() => router.push(target as never)}
            />
          ) : null}
          <Button
            label={message.archived_at && !archive.isSuccess ? t.unarchive : t.archive}
            variant="secondary"
            icon="archive-outline"
            busy={archive.isPending}
            disabled={archive.isSuccess}
            onPress={() => archive.mutate(Boolean(message.archived_at))}
          />
        </>
      )}
    </Screen>
  );
}

// ------------------------------------------------------------------ events (S-44..S-46)

export function EventsScreen() {
  const t = STRINGS.events;
  const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming');
  const [category, setCategory] = useState('any');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const past = when === 'past';
  const q = useQuery({
    queryKey: ['events', when, category, search],
    queryFn: ({ signal }) =>
      api().announcements.events(
        {
          past,
          q: search || undefined,
          category: category === 'any' ? undefined : category,
        },
        signal,
      ),
  });
  // "Past" asks the server for every event; show only those that have ended.
  const items = (q.data ?? []).filter(
    (e) => !past || new Date(e.event_ends_at ?? e.event_starts_at).getTime() < q.dataUpdatedAt,
  );
  return (
    <Screen edges={[]} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Segmented
        label="Show"
        value={when}
        onChange={(v) => setWhen(v as 'upcoming' | 'past')}
        options={[
          { value: 'upcoming', label: t.upcoming },
          { value: 'past', label: t.past },
        ]}
      />
      <Field
        label={t.search}
        value={typed}
        maxLength={100}
        returnKeyType="search"
        onChangeText={(text) => {
          setTyped(text);
          if (!text) setSearch('');
        }}
        onSubmitEditing={() => setSearch(typed.trim())}
      />
      <Chips
        label={t.category}
        value={category}
        onChange={setCategory}
        options={[
          { value: 'any', label: t.allCategories },
          ...Object.entries(t.categories).map(([value, label]) => ({ value, label })),
        ]}
      />
      {q.isPending ? (
        <LoadingCards label="Loading events" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="calendar-outline"
          title={search || category !== 'any' ? t.noMatch : past ? t.noPast : t.noUpcoming}
        />
      ) : (
        items.map((e) => (
          <Card key={e.id} title={e.title} icon="calendar-number-outline">
            <T variant="body">
              {`${formatDateTime(e.event_starts_at)}${
                e.event_ends_at ? ` – ${formatDateTime(e.event_ends_at)}` : ''
              }`}
            </T>
            {e.event_venue ? <T variant="muted">{`${t.venue}: ${e.event_venue}`}</T> : null}
            {e.event_organizer ? (
              <T variant="muted">{`${t.organizer}: ${e.event_organizer}`}</T>
            ) : null}
            {e.summary ? (
              <T variant="muted" numberOfLines={3}>
                {e.summary}
              </T>
            ) : null}
            {e.event_registration ? (
              <T variant="body">{`${t.registration}: ${e.event_registration}`}</T>
            ) : null}
            <Row style={{ gap: 8, flexWrap: 'wrap' }}>
              {PRIORITY[e.priority] ? (
                <Badge label={sentence(e.priority)} tone={PRIORITY[e.priority]} />
              ) : null}
              {e.attachment_count ? <Badge label={t.attachments(e.attachment_count)} /> : null}
            </Row>
            <Button
              label={t.details}
              variant="ghost"
              icon="arrow-forward"
              onPress={() => router.push({ pathname: '/notices/[id]', params: { id: e.id } })}
            />
          </Card>
        ))
      )}
    </Screen>
  );
}

// ------------------------------------------------------------------ notices

export function NoticesScreen() {
  const q = useInfiniteQuery({
    queryKey: ['notices'],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api().announcements.feed({ page: pageParam, page_size: PAGE }, signal),
    getNextPageParam: (last) =>
      last.page * last.page_size < last.total ? last.page + 1 : undefined,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Screen edges={[]} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isPending ? (
        <LoadingCards label="Loading notices" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="megaphone-outline"
          title="No notices"
          detail="Notices and events from the college appear here."
        />
      ) : (
        <Card>
          {items.map((n) => (
            <ListRow
              key={n.id}
              unread={!n.is_read}
              title={n.title}
              subtitle={`${n.kind_label} · ${formatDate(n.published_at)}${n.event_starts_at ? ` · event ${formatDateTime(n.event_starts_at)}` : ''}`}
              right={
                PRIORITY[n.priority] ? (
                  <Badge label={sentence(n.priority)} tone={PRIORITY[n.priority]} />
                ) : null
              }
              onPress={() => router.push({ pathname: '/notices/[id]', params: { id: n.id } })}
            />
          ))}
          {q.hasNextPage ? (
            <Button
              label="Load more"
              variant="ghost"
              busy={q.isFetchingNextPage}
              onPress={() => void q.fetchNextPage()}
            />
          ) : null}
        </Card>
      )}
    </Screen>
  );
}

export function NoticeScreen({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [opening, setOpening] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['notice', id],
    queryFn: async ({ signal }) => {
      const notice = await api().announcements.read(id, signal);
      void queryClient.invalidateQueries({ queryKey: ['notices'] });
      return notice;
    },
  });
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
    <Screen edges={[]}>
      {q.isPending ? (
        <LoadingCards label="Loading notice" count={1} />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <Header
            title={q.data.title}
            subtitle={`${q.data.kind_label} · ${formatDate(q.data.published_at)}`}
          />
          {q.data.event_starts_at ? (
            <StatusNote
              icon="calendar-outline"
              title={`Event: ${formatDateTime(q.data.event_starts_at)}${q.data.event_ends_at ? ` – ${formatDateTime(q.data.event_ends_at)}` : ''}`}
              detail={
                [
                  q.data.event_venue,
                  q.data.event_organizer
                    ? `${STRINGS.events.organizer}: ${q.data.event_organizer}`
                    : null,
                  q.data.event_registration
                    ? `${STRINGS.events.registration}: ${q.data.event_registration}`
                    : null,
                ]
                  .filter(Boolean)
                  .join('\n') || undefined
              }
            />
          ) : null}
          <Card>
            <T variant="body" selectable>
              {q.data.body}
            </T>
          </Card>
          {q.data.attachments.length ? (
            <Card title="Attachments" icon="attach-outline">
              {q.data.attachments.map((a) => (
                <ListRow
                  key={a.id}
                  icon="document-outline"
                  title={a.original_name}
                  subtitle={`${Math.max(1, Math.round(a.size_bytes / 1024))} KB`}
                  right={opening === a.id ? <Badge label="Opening…" /> : null}
                  onPress={() => void open(a.id, a.original_name)}
                  accessibilityLabel={`Open attachment ${a.original_name}`}
                />
              ))}
            </Card>
          ) : null}
        </>
      )}
    </Screen>
  );
}

// ------------------------------------------------------------------ forms (families)

/** The spec's status word and colour for a family's form (S-50, A-203). */
const FORM_TONE: Record<FormDisplayStatus, Tone> = {
  not_started: 'warning',
  draft: 'neutral',
  submitted: 'info',
  under_review: 'info',
  approved: 'success',
  rejected: 'danger',
  changes_requested: 'warning',
};
function familyFormStatus(f: PortalFormItem): { label: string; tone: Tone } {
  const word: FormDisplayStatus =
    f.display_status ??
    (f.status === 'pending'
      ? 'not_started'
      : f.status === 'resubmission_requested'
        ? 'changes_requested'
        : f.status);
  return { label: STRINGS.forms.status[word], tone: FORM_TONE[word] };
}

export function FormsScreen() {
  const { selectedId } = useStudent();
  const q = useQuery({
    queryKey: ['portal', 'forms', selectedId],
    queryFn: ({ signal }) =>
      api().forms.portal.list(selectedId ? { student_id: selectedId } : {}, signal),
  });
  return (
    <Screen edges={[]} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <StudentPicker />
      <StatusNote
        icon="globe-outline"
        title="Fill in forms on the web portal"
        detail="Forms can have file uploads and long answers, so the app shows their status. Tap a form to fill it in, save a draft or send it on the portal."
      >
        <View style={{ marginTop: 8 }}>
          <Button
            label="Open the web portal"
            variant="secondary"
            icon="open-outline"
            onPress={() => void WebBrowser.openBrowserAsync(`${config.portalUrl}/forms`)}
          />
        </View>
      </StatusNote>
      {q.isPending ? (
        <LoadingCards label="Loading forms" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.forms.length === 0 ? (
        <EmptyState
          icon="clipboard-outline"
          title="No forms"
          detail="Forms the college sends you appear here."
        />
      ) : (
        <Card>
          {q.data.forms.map((f) => (
            <ListRow
              key={f.id}
              title={f.title}
              subtitle={`${f.student_name}${f.due_at ? ` · due ${formatDate(f.due_at)}` : ''}${f.submitted_at ? ` · sent ${formatDate(f.submitted_at)}` : ''}`}
              right={
                f.is_overdue ? (
                  <Badge label="Overdue" tone="danger" />
                ) : (
                  <Badge label={familyFormStatus(f).label} tone={familyFormStatus(f).tone} />
                )
              }
              onPress={() =>
                void WebBrowser.openBrowserAsync(
                  `${config.portalUrl}/forms/${encodeURIComponent(f.id)}`,
                )
              }
              accessibilityLabel={`${f.title}, ${familyFormStatus(f).label}. Open on the web portal`}
            />
          ))}
        </Card>
      )}
    </Screen>
  );
}

/** Opens a fee receipt PDF (families). */
export function ReceiptScreen({ id, no }: { id: string; no?: string }) {
  const open = useQuery({
    queryKey: ['receipt', id],
    queryFn: async () => {
      await openPrivateFile(
        `/fees/payments/${encodeURIComponent(id)}/receipt?format=pdf`,
        `receipt-${no ?? id}.pdf`,
      );
      return true;
    },
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
  });
  return (
    <Screen edges={[]}>
      <Header title={`Receipt ${no ?? ''}`.trim()} />
      {open.isFetching ? (
        <LoadingCards label="Opening the receipt" count={1} />
      ) : open.error ? (
        <ErrorState message={errorMessage(open.error)} onRetry={() => void open.refetch()} />
      ) : (
        <Card>
          <T variant="muted">{"The receipt opened in your phone's PDF viewer."}</T>
          <View style={{ height: 8 }} />
          <Button
            label="Open again"
            variant="secondary"
            icon="document-outline"
            onPress={() => void open.refetch()}
          />
        </Card>
      )}
    </Screen>
  );
}
