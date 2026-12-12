/** Screens every mobile role has: inbox, notices, documents, forms, receipts. */
import type { InboxNotification } from '@educonnect/api-client';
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
  Header,
  ListRow,
  LoadingCards,
  Row,
  Screen,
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
import { StudentPicker } from './family';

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

export function InboxScreen() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const q = useInfiniteQuery({
    queryKey: ['inbox', 'list', unreadOnly],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api().notifications.list({ page: pageParam, page_size: PAGE, unread: unreadOnly }, signal),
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
      <Header title="Inbox" subtitle={unread ? `${unread} unread` : 'All caught up'} />
      <Row style={{ gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button
            label={unreadOnly ? 'Show all' : 'Unread only'}
            variant="secondary"
            icon="filter-outline"
            onPress={() => setUnreadOnly((v) => !v)}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            label="Mark all read"
            variant="secondary"
            icon="checkmark-done-outline"
            disabled={!unread}
            busy={readAll.isPending}
            onPress={() => readAll.mutate()}
          />
        </View>
      </Row>
      {q.isPending ? (
        <LoadingCards label="Loading messages" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="mail-open-outline"
          title={unreadOnly ? 'No unread messages' : 'No messages yet'}
          detail="Messages from the college about attendance, fees, results and forms appear here."
        />
      ) : (
        <Card>
          {items.map((n) => (
            <ListRow
              key={n.id}
              unread={!n.read_at}
              title={n.title}
              subtitle={`${formatDateTime(n.created_at)}${n.student_name ? ` · ${n.student_name}` : ''}`}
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

/** Finds a message in the cached inbox pages (or the first pages from the server). */
async function findMessage(id: string, signal: AbortSignal): Promise<InboxNotification | null> {
  for (let page = 1; page <= 5; page++) {
    const result = await api().notifications.list({ page, page_size: 50 }, signal);
    const found = result.items.find((n) => n.id === id);
    if (found) return found;
    if (page * 50 >= result.total) break;
  }
  return null;
}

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
        .then(() => queryClient.invalidateQueries({ queryKey: ['inbox'] }))
        .catch(() => undefined);
    }
  }, [message, queryClient]);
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
          <Row style={{ gap: 8 }}>
            <Badge label={sentence(message.category)} tone="brand" />
            {PRIORITY[message.priority] ? (
              <Badge label={sentence(message.priority)} tone={PRIORITY[message.priority]} />
            ) : null}
            {message.student_name ? <Badge label={message.student_name} /> : null}
          </Row>
          <Card>
            <T variant="body" selectable>
              {message.body}
            </T>
          </Card>
          {target ? (
            <Button
              label="Open"
              icon="arrow-forward"
              onPress={() => router.push(target as never)}
            />
          ) : null}
        </>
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
              detail={q.data.event_venue ?? undefined}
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

const FORM_STATUS: Record<string, Tone> = {
  approved: 'success',
  submitted: 'info',
  resubmission_requested: 'warning',
  rejected: 'danger',
};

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
        detail="Forms can have file uploads and long answers, so the app shows their status; filling them in happens on the portal."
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
                <Badge
                  label={
                    f.is_late && f.status === 'pending'
                      ? 'Overdue'
                      : f.status === 'resubmission_requested'
                        ? 'Send again'
                        : sentence(f.status)
                  }
                  tone={
                    f.is_late && f.status === 'pending'
                      ? 'danger'
                      : (FORM_STATUS[f.status] ?? 'neutral')
                  }
                />
              }
            />
          ))}
        </Card>
      )}
    </Screen>
  );
}

// ------------------------------------------------------------------ documents (families)

const DOC_STATUS: Record<string, Tone> = {
  verified: 'success',
  pending: 'warning',
  rejected: 'danger',
};

export function DocumentsScreen() {
  const { selectedId } = useStudent();
  const toast = useToast();
  const [opening, setOpening] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['portal', 'documents', selectedId],
    queryFn: ({ signal }) => api().documents.forStudent(selectedId!, signal),
    enabled: selectedId !== null,
  });
  const open = async (id: string, name: string) => {
    setOpening(id);
    try {
      await openPrivateFile(`/documents/${encodeURIComponent(id)}/file`, name);
    } catch (e) {
      toast(errorMessage(e), 'danger');
    } finally {
      setOpening(null);
    }
  };
  const docs = (q.data?.documents ?? []).filter((d) => d.verification_status !== 'superseded');
  return (
    <Screen edges={[]} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <StudentPicker />
      <StatusNote
        icon="cloud-upload-outline"
        title="Uploading is done on the web portal"
        detail="You can open your documents here. To upload or replace one, use the portal."
      />
      {!selectedId || q.isPending ? (
        <LoadingCards label="Loading documents" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : docs.length === 0 ? (
        <EmptyState icon="folder-open-outline" title="No documents yet" />
      ) : (
        <Card>
          {docs.map((d) => (
            <ListRow
              key={d.id}
              icon="document-text-outline"
              title={d.title}
              subtitle={`${d.category_label} · ${d.original_name}${d.verification_remarks ? ` · ${d.verification_remarks}` : ''}`}
              right={
                opening === d.id ? (
                  <Badge label="Opening…" />
                ) : (
                  <Badge
                    label={sentence(d.verification_status)}
                    tone={DOC_STATUS[d.verification_status] ?? 'neutral'}
                  />
                )
              }
              onPress={() => void open(d.id, d.original_name)}
              accessibilityLabel={`${d.title}, ${d.verification_status}. Open the file`}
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
