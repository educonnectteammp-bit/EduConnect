import type { InboxNotification } from '@educonnect/api-client';
import { errorMessage, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Pagination,
  Spinner,
  cx,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  BellRing,
  CalendarCheck,
  ClipboardList,
  Megaphone,
  MessageSquare,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { inboxKey } from '../lib/portal';

const PAGE_SIZE = 20;

const CATEGORY: Record<string, { label: string; icon: typeof Wallet; to?: string }> = {
  attendance: { label: 'Attendance', icon: CalendarCheck, to: '/attendance' },
  fee: { label: 'Fees', icon: Wallet, to: '/fees' },
  exam: { label: 'Results', icon: Award, to: '/results' },
  form: { label: 'Forms', icon: ClipboardList, to: '/forms' },
  announcement: { label: 'Announcements', icon: Megaphone, to: '/notices' },
  general: { label: 'Messages', icon: MessageSquare },
  account: { label: 'Account', icon: BellRing, to: '/account' },
};

function target(n: InboxNotification): string | undefined {
  if (n.link && n.link.startsWith('/')) return n.link;
  const c = CATEGORY[n.category];
  if (!c?.to) return undefined;
  if (n.student_id && ['/attendance', '/fees', '/results'].includes(c.to)) {
    return `${c.to}/${n.student_id}`;
  }
  return c.to;
}

/** Everything the college sent to this account, newest first. */
export function InboxPage() {
  const toast = useToast();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const inbox = useQuery({
    queryKey: [...inboxKey, page, unreadOnly],
    queryFn: ({ signal }) =>
      api.notifications.list({ page, page_size: PAGE_SIZE, unread: unreadOnly }, signal),
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: inboxKey });
    void client.invalidateQueries({ queryKey: ['portal', 'dashboard'] });
  };
  const markOne = useMutation({
    mutationFn: (id: string) => api.notifications.markRead(id),
    onSuccess: refresh,
    onError: (e) => toast.error('Could not update', errorMessage(e)),
  });
  const markAll = useMutation({
    mutationFn: () => api.notifications.markAllRead(),
    onSuccess: (r) => {
      toast.success(r.updated ? `Marked ${r.updated} as read` : 'Everything was already read');
      refresh();
    },
    onError: (e) => toast.error('Could not update', errorMessage(e)),
  });

  return (
    <>
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Inbox' }]} />
      <PageHeader
        title="Inbox"
        description="Messages from the college about attendance, fees, results, forms and announcements."
        actions={
          <Button
            variant="secondary"
            onClick={() => markAll.mutate()}
            disabled={markAll.isPending || !inbox.data?.unread}
          >
            Mark all as read
          </Button>
        }
      />
      <div role="radiogroup" aria-label="Show" className="mb-4 flex gap-2">
        {[
          { value: false, label: 'All messages' },
          { value: true, label: `Unread${inbox.data ? ` (${inbox.data.unread})` : ''}` },
        ].map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={unreadOnly === o.value}
            onClick={() => {
              setUnreadOnly(o.value);
              setPage(1);
            }}
            className={cx(
              'h-9 rounded-full border px-3 text-sm font-medium',
              unreadOnly === o.value
                ? 'border-brand-600 bg-brand-50 text-brand-800'
                : 'border-line text-ink-muted hover:text-ink',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>

      {inbox.isPending ? (
        <div className="flex justify-center py-8">
          <Spinner label="Loading messages" />
        </div>
      ) : inbox.isError ? (
        <Alert
          tone="danger"
          title="We couldn't load your messages"
          action={
            <Button variant="secondary" size="sm" onClick={() => void inbox.refetch()}>
              Try again
            </Button>
          }
        >
          {errorMessage(inbox.error)}
        </Alert>
      ) : inbox.data.items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BellRing className="size-5" aria-hidden />}
            title={unreadOnly ? 'No unread messages' : 'No messages yet'}
            description="When the college sends an alert or reminder, it appears here too, even if email or WhatsApp is switched off."
          />
        </Card>
      ) : (
        <>
          <Card>
            <ul className="divide-y divide-line">
              {inbox.data.items.map((n) => {
                const c = CATEGORY[n.category] ?? CATEGORY.general!;
                const Icon = c.icon;
                const to = target(n);
                const unread = !n.read_at;
                return (
                  <li
                    key={n.id}
                    className={cx('flex gap-3 px-4 py-4 sm:px-5', unread && 'bg-brand-50/40')}
                  >
                    <span
                      className={cx(
                        'flex size-9 shrink-0 items-center justify-center rounded-full',
                        unread ? 'bg-brand-100 text-brand-800' : 'bg-subtle text-ink-muted',
                      )}
                    >
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className={cx('text-sm text-ink', unread && 'font-semibold')}>
                          {n.title}
                        </span>
                        {unread ? <Badge tone="info">New</Badge> : null}
                        {n.priority === 'urgent' ? <Badge tone="danger">Urgent</Badge> : null}
                        {n.priority === 'important' ? (
                          <Badge tone="warning">Important</Badge>
                        ) : null}
                      </p>
                      <p className="mt-1 text-sm whitespace-pre-line text-ink-muted">{n.body}</p>
                      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
                        <span>{formatDateTime(n.created_at)}</span>
                        <span>{c.label}</span>
                        {n.student_name ? <span>About {n.student_name}</span> : null}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-3">
                        {to ? (
                          <Link
                            to={to}
                            onClick={() => (unread ? markOne.mutate(n.id) : undefined)}
                            className="text-sm font-medium text-brand-700 hover:underline"
                          >
                            Open
                          </Link>
                        ) : null}
                        {unread ? (
                          <button
                            type="button"
                            onClick={() => markOne.mutate(n.id)}
                            disabled={markOne.isPending}
                            className="text-sm font-medium text-ink-muted hover:text-ink hover:underline"
                          >
                            Mark as read
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
          <Pagination
            page={inbox.data.page}
            pageSize={inbox.data.page_size}
            total={inbox.data.total}
            onPageChange={setPage}
          />
        </>
      )}
    </>
  );
}
