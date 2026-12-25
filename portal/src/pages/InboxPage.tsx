import { STRINGS, type InboxCategory } from '@educonnect/api-client';
import { errorMessage, formatDateTime, messageKind } from '@educonnect/screens';
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  ChoicePills,
  ContentSkeleton,
  cx,
  EmptyState,
  IconTile,
  Pagination,
  SelectField,
  TextField,
  useToast,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  BellRing,
  CheckCheck,
  ChevronRight,
  MailOpen,
  Paperclip,
  Search,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { LoadError, PortalHeader } from '../components/PortalHeader';
import { api } from '../lib/api';
import { messageTarget } from '../lib/inbox';
import { inboxKey } from '../lib/portal';

const PAGE_SIZE = 20;

type View = 'all' | 'unread' | 'archived';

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
      <PortalHeader
        crumbs={[{ label: 'Inbox' }]}
        title="Inbox"
        description="Messages from the college about attendance, fees, results, forms and announcements."
        actions={
          <Button
            variant="secondary"
            leadingIcon={<CheckCheck className="size-4" aria-hidden />}
            onClick={() => markAll.mutate()}
            disabled={markAll.isPending || !inbox.data?.unread}
          >
            Mark all as read
          </Button>
        }
      />
      <ChoicePills<View>
        label="Show"
        className="mb-4"
        value={view}
        onChange={(v) => {
          setView(v);
          setPage(1);
        }}
        options={[
          { value: 'all', label: t.all },
          { value: 'unread', label: t.unread(inbox.data ? inbox.data.unread : null) },
          { value: 'archived', label: t.archived },
        ]}
      />
      <form
        role="search"
        className="mb-6 grid gap-3 rounded-card border border-line/70 bg-surface p-4 shadow-card sm:grid-cols-[1fr_14rem_auto] sm:items-end sm:p-5"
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
        <Button
          type="submit"
          variant="secondary"
          leadingIcon={<Search className="size-4" aria-hidden />}
        >
          Search
        </Button>
      </form>

      {inbox.isPending ? (
        <ContentSkeleton label="Loading messages" />
      ) : inbox.isError ? (
        <LoadError
          title="We couldn't load your messages"
          error={inbox.error}
          retry={() => void inbox.refetch()}
        />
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
            <ul className="divide-y divide-line/70">
              {inbox.data.items.map((n) => {
                const { icon, label } = messageKind(n);
                const to = messageTarget(n);
                const unread = !n.read_at;
                const quiet = buttonStyles({ variant: 'ghost', size: 'sm' });
                return (
                  <li
                    key={n.id}
                    className={cx(
                      'flex gap-3 px-4 py-4 transition-colors sm:gap-4 sm:px-5',
                      unread && 'bg-info-soft/40',
                    )}
                  >
                    <IconTile icon={icon} tone={unread ? 'info' : 'neutral'} />
                    <div className="min-w-0 flex-1">
                      <h2
                        className={cx(
                          'flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.9375rem] break-words text-ink',
                          unread ? 'font-semibold' : 'font-medium',
                        )}
                      >
                        {n.title}
                        {unread ? <Badge tone="info">New</Badge> : null}
                        {n.priority === 'urgent' ? <Badge tone="danger">Urgent</Badge> : null}
                        {n.priority === 'important' ? (
                          <Badge tone="warning">Important</Badge>
                        ) : null}
                      </h2>
                      <p className="mt-1 max-w-prose text-sm leading-6 break-words whitespace-pre-line text-ink-muted">
                        {n.body}
                      </p>
                      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                        <span>{formatDateTime(n.created_at)}</span>
                        <span>{label}</span>
                        {n.sender ? <span>{t.from(n.sender, Boolean(n.automatic))}</span> : null}
                        {n.student_name ? <span>About {n.student_name}</span> : null}
                        {n.attachment_count ? (
                          <span className="inline-flex items-center gap-1">
                            <Paperclip className="size-3.5" aria-hidden />
                            {t.attachments(n.attachment_count)}
                          </span>
                        ) : null}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {to ? (
                          <Link
                            to={to}
                            onClick={() => (unread ? markOne.mutate(n.id) : undefined)}
                            className={buttonStyles({
                              variant: 'secondary',
                              size: 'sm',
                              className: 'mr-1.5',
                            })}
                          >
                            Open
                            <ChevronRight className="size-4" aria-hidden />
                          </Link>
                        ) : null}
                        {unread ? (
                          <button
                            type="button"
                            onClick={() => markOne.mutate(n.id)}
                            disabled={markOne.isPending}
                            className={quiet}
                          >
                            <MailOpen className="size-4" aria-hidden />
                            Mark as read
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => archive.mutate({ id: n.id, back: Boolean(n.archived_at) })}
                          disabled={archive.isPending}
                          aria-label={`${n.archived_at ? t.unarchive : t.archive}: ${n.title}`}
                          className={quiet}
                        >
                          {n.archived_at ? (
                            <ArchiveRestore className="size-4" aria-hidden />
                          ) : (
                            <Archive className="size-4" aria-hidden />
                          )}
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
