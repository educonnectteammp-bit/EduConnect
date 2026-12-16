import type { InboxCategory, InboxNotification } from '@educonnect/api-client';
import { STRINGS } from '@educonnect/api-client';
import { errorMessage, formatDateTime } from '@educonnect/screens';
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  ContentSkeleton,
  cx,
  EmptyState,
  PageHeader,
  Pagination,
  SelectField,
  TextField,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  BellRing,
  CalendarCheck,
  ClipboardList,
  CalendarDays,
  Paperclip,
  UserRound,
  Megaphone,
  MessageSquare,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { inboxKey } from '../lib/portal';

const PAGE_SIZE = 20;

type View = 'all' | 'unread' | 'archived';
const INBOX_ICON: Record<InboxCategory, typeof Wallet> = {
  general: MessageSquare,
  academic: ClipboardList,
  attendance: CalendarCheck,
  fees: Wallet,
  exam: Award,
  events: CalendarDays,
  account: UserRound,
  important: Megaphone,
};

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
  const t = STRINGS.inbox;
  const [page, setPage] = useState(1);
  const [view, setView] = useState<View>('all');
  const [category, setCategory] = useState<InboxCategory | ''>('');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const unreadOnly = view === 'unread';
  const filtered = Boolean(q || category);
  const inbox = useQuery({
    queryKey: [...inboxKey, page, view, category, q],
    queryFn: ({ signal }) =>
      api.notifications.list(
        {
          page,
          page_size: PAGE_SIZE,
          unread: unreadOnly,
          archived: view === 'archived',
          q: q || undefined,
          category: category || undefined,
        },
        signal,
      ),
    placeholderData: (previous) => previous,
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
  const archive = useMutation({
    mutationFn: ({ id, back }: { id: string; back: boolean }) =>
      back ? api.notifications.unarchive(id) : api.notifications.archive(id),
    onSuccess: (_r, { back }) => {
      toast.success(back ? t.unarchivedToast : t.archivedToast);
      refresh();
    },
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
      <div role="radiogroup" aria-label="Show" className="mb-4 flex flex-wrap gap-2">
        {(
          [
            { value: 'all', label: t.all },
            { value: 'unread', label: t.unread(inbox.data ? inbox.data.unread : null) },
            { value: 'archived', label: t.archived },
          ] as const
        ).map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={view === o.value}
            onClick={() => {
              setView(o.value);
              setPage(1);
            }}
            className={cx(
              'h-9 rounded-full border px-3 text-sm font-medium',
              view === o.value
                ? 'border-brand-600 bg-brand-50 text-brand-800'
                : 'border-line text-ink-muted hover:text-ink',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <form
        role="search"
        className="mb-4 grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(typed.trim());
          setPage(1);
        }}
      >
        <TextField
          label={t.search}
          type="search"
          value={typed}
          maxLength={100}
          onChange={(e) => {
            setTyped(e.target.value);
            if (!e.target.value) {
              setQ('');
              setPage(1);
            }
          }}
        />
        <SelectField
          label={t.category}
          value={category}
          onChange={(e) => {
            setCategory(e.target.value as InboxCategory | '');
            setPage(1);
          }}
          options={[
            { value: '', label: t.allCategories },
            ...(Object.keys(t.categories) as InboxCategory[]).map((c) => ({
              value: c,
              label: t.categories[c],
            })),
          ]}
        />
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>

      {inbox.isPending ? (
        <ContentSkeleton label="Loading messages" />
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
            title={
              filtered
                ? t.noMatch
                : view === 'archived'
                  ? t.noArchived
                  : unreadOnly
                    ? 'No unread messages'
                    : 'No messages yet'
            }
            description="When the college sends an alert or reminder, it appears here too, even if email or WhatsApp is switched off."
          />
        </Card>
      ) : (
        <>
          <Card>
            <ul className="divide-y divide-line">
              {inbox.data.items.map((n) => {
                const c = CATEGORY[n.category] ?? CATEGORY.general!;
                const Icon = n.inbox_category ? INBOX_ICON[n.inbox_category] : c.icon;
                const label = n.inbox_category ? t.categories[n.inbox_category] : c.label;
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
                        <span>{label}</span>
                        {n.sender ? <span>{t.from(n.sender, Boolean(n.automatic))}</span> : null}
                        {n.student_name ? <span>About {n.student_name}</span> : null}
                        {n.attachment_count ? (
                          <span className="inline-flex items-center gap-1">
                            <Paperclip className="size-3" aria-hidden />
                            {t.attachments(n.attachment_count)}
                          </span>
                        ) : null}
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
                        <button
                          type="button"
                          onClick={() => archive.mutate({ id: n.id, back: Boolean(n.archived_at) })}
                          disabled={archive.isPending}
                          aria-label={`${n.archived_at ? t.unarchive : t.archive}: ${n.title}`}
                          className="text-sm font-medium text-ink-muted hover:text-ink hover:underline"
                        >
                          {n.archived_at ? t.unarchive : t.archive}
                        </button>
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
