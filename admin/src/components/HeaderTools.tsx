import type { SearchHit } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDateTime, messageKind } from '@educonnect/screens';
import {
  Button,
  cx,
  EmptyState,
  ErrorState,
  fieldStyles,
  IconTile,
  NavCount,
  Popover,
  popoverStyles,
  Skeleton,
  useDismiss,
} from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, Building2, Check, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { problemText } from '../lib/admin';
import { setInstitutionScope, useInstitutionScope } from '../lib/institutionScope';

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** Rows of a header panel while its list loads. */
function PanelSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-4 p-4">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-9" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-3/5" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------ search

const GROUPS = [
  { key: 'students', label: 'Students', path: '/students/' },
  { key: 'teachers', label: 'Teachers', path: '/teachers/' },
  { key: 'parents', label: 'Parents', path: '/parents/' },
] as const;

/**
 * Global search across students, teachers and parents (GET /admin/search).
 * Combobox: arrow keys move through results, Enter opens one, Escape closes.
 */
export function HeaderSearch() {
  const { api } = useAuth();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const term = useDebounced(text.trim(), 250);

  const results = useQuery({
    queryKey: ['admin', 'search', term],
    queryFn: ({ signal }) => api.admin.search(term, signal),
    enabled: term.length >= 2,
    staleTime: 15_000,
  });
  useDismiss(open, () => setOpen(false), root, input);

  const flat: { group: string; hit: SearchHit; to: string }[] = [];
  if (results.data) {
    for (const g of GROUPS) {
      for (const hit of results.data[g.key])
        flat.push({ group: g.label, hit, to: `${g.path}${hit.id}` });
    }
  }

  function go(to: string) {
    setOpen(false);
    setText('');
    void navigate(to);
  }

  const showPanel = open && term.length >= 2;

  return (
    <div ref={root} className="relative w-full max-w-md">
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint"
        aria-hidden
      />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label="Search students, teachers and parents"
        aria-expanded={showPanel}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showPanel && flat[active] ? `${listId}-${active}` : undefined}
        placeholder="Search people…"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (!showPanel || flat.length === 0) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => (a + 1) % flat.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => (a - 1 + flat.length) % flat.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const target = flat[active];
            if (target) go(target.to);
          }
        }}
        className={fieldStyles({ className: 'h-11 pr-3 pl-9' })}
      />
      {showPanel ? (
        <div
          data-card
          className={popoverStyles(
            'mt-2 max-h-96 overflow-y-auto py-1 max-sm:fixed max-sm:inset-x-2 max-sm:top-16 max-sm:mt-0 sm:absolute sm:inset-x-0',
          )}
        >
          {results.isPending || (results.isFetching && !results.data) ? (
            <PanelSkeleton label="Searching" />
          ) : results.isError ? (
            <ErrorState
              compact
              className="p-4"
              message={problemText(results.error)}
              onRetry={() => void results.refetch()}
            />
          ) : flat.length === 0 ? (
            <p className="px-4 py-3 text-sm text-ink-muted">No people match “{term}”.</p>
          ) : (
            <ul id={listId} role="listbox" aria-label="Search results">
              {flat.map((item, index) => (
                <li
                  key={`${item.group}-${item.hit.id}`}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  onPointerEnter={() => setActive(index)}
                  onClick={() => go(item.to)}
                  className={`cursor-pointer px-4 py-2 ${index === active ? 'bg-subtle' : ''}`}
                >
                  {index === 0 || flat[index - 1]?.group !== item.group ? (
                    <span className="mb-1 block text-[11px] font-semibold tracking-wide text-ink-faint uppercase">
                      {item.group}
                    </span>
                  ) : null}
                  <span className="block truncate text-sm font-medium text-ink">
                    {item.hit.title}
                  </span>
                  {item.hit.subtitle ? (
                    <span className="block truncate text-xs text-ink-muted">
                      {item.hit.subtitle}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------- notifications

const headerButton = 'relative flex size-10 items-center justify-center text-ink-muted';

/** Bell with the unread count; the panel lists the latest notifications. */
export function NotificationBell() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const inbox = useQuery({
    queryKey: ['me', 'notifications'],
    queryFn: ({ signal }) => api.notifications.list({ page_size: 8 }, signal),
    refetchInterval: 60_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['me', 'notifications'] });
  const markRead = useMutation({
    mutationFn: (id: string) => api.notifications.markRead(id),
    onSuccess: refresh,
  });
  const markAll = useMutation({
    mutationFn: () => api.notifications.markAllRead(),
    onSuccess: refresh,
  });
  const unread = inbox.data?.unread ?? 0;

  return (
    <Popover
      label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
      wide
      className="sm:w-96"
      buttonClassName={headerButton}
      trigger={
        <>
          <Bell className="size-5" aria-hidden />
          <NavCount value={unread} className="absolute -top-0.5 -right-0.5" />
        </>
      }
    >
      {() => (
        <>
          <div className="flex min-h-14 items-center justify-between border-b border-line/70 px-4 py-2">
            <h2 className="text-sm font-semibold text-ink">Notifications</h2>
            {unread ? (
              <Button
                variant="ghost"
                size="sm"
                loading={markAll.isPending}
                onClick={() => markAll.mutate()}
              >
                Mark all read
              </Button>
            ) : null}
          </div>
          {inbox.isPending ? (
            <PanelSkeleton label="Loading notifications" />
          ) : inbox.isError ? (
            <ErrorState
              compact
              className="p-4"
              message={problemText(inbox.error)}
              onRetry={() => void inbox.refetch()}
            />
          ) : inbox.data.items.length === 0 ? (
            <EmptyState
              className="py-8"
              icon={<BellOff aria-hidden />}
              title="You have no notifications"
              description="News about your work in EduConnect appears here."
            />
          ) : (
            <ul className="max-h-96 divide-y divide-line overflow-y-auto">
              {inbox.data.items.map((n) => {
                const kind = messageKind(n);
                return (
                  <li
                    key={n.id}
                    className={cx('flex gap-3 px-4 py-3', !n.read_at && 'bg-info-soft/60')}
                  >
                    <IconTile
                      icon={kind.icon}
                      tone={n.priority === 'normal' ? 'brand' : 'warning'}
                      className="size-9"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium break-words text-ink">
                        {n.read_at ? null : (
                          <>
                            <span
                              aria-hidden
                              className="mr-1.5 mb-px inline-block size-2 rounded-full bg-brand-700"
                            />
                            <span className="sr-only">Unread: </span>
                          </>
                        )}
                        {n.title}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-xs break-words text-ink-muted">
                        {n.body}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2">
                        <p className="text-[11px] text-ink-muted">
                          {kind.label} · {formatDateTime(n.created_at)}
                        </p>
                        {n.read_at ? null : (
                          <button
                            type="button"
                            onClick={() => markRead.mutate(n.id)}
                            className="-my-1 inline-flex min-h-7 shrink-0 items-center rounded-control px-1.5 text-xs font-medium text-brand-700 hover:underline pointer-coarse:min-h-11"
                          >
                            Mark read
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {inbox.data && inbox.data.total > inbox.data.items.length ? (
            <p className="border-t border-line/70 px-4 py-2.5 text-xs text-ink-muted">
              Showing the latest {inbox.data.items.length} of {inbox.data.total}.
            </p>
          ) : null}
        </>
      )}
    </Popover>
  );
}

// ------------------------------------------------- college switcher

/** Super administrators choose which college the admin screens work on. */
export function InstitutionSwitcher() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const scope = useInstitutionScope();
  const institutions = useQuery({
    queryKey: ['admin', 'institutions'],
    queryFn: ({ signal }) => api.admin.institution.list(signal),
    staleTime: 60_000,
  });
  const current = institutions.data?.find((i) => i.id === scope);

  return (
    <Popover
      label={current ? `College: ${current.name}. Change college` : 'Choose a college'}
      wide
      className="sm:w-80"
      buttonClassName={headerButton}
      trigger={
        <>
          <Building2 className="size-5" aria-hidden />
          {scope ? null : (
            <span aria-hidden className="absolute top-2 right-2 size-2 rounded-full bg-warning" />
          )}
        </>
      }
    >
      {(close) => (
        <>
          <p className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">
            Working on
          </p>
          {institutions.isPending ? (
            <PanelSkeleton label="Loading colleges" />
          ) : institutions.isError ? (
            <ErrorState
              compact
              className="p-4"
              message={problemText(institutions.error)}
              onRetry={() => void institutions.refetch()}
            />
          ) : (
            <ul className="max-h-80 overflow-y-auto py-1">
              {institutions.data.map((i) => (
                <li key={i.id}>
                  <button
                    type="button"
                    aria-pressed={i.id === scope}
                    onClick={() => {
                      close();
                      if (i.id === scope) return;
                      setInstitutionScope(i.id);
                      void queryClient.resetQueries({ queryKey: ['admin'] });
                      void queryClient.resetQueries({ queryKey: ['students'] });
                    }}
                    className={cx(
                      'flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-subtle',
                      i.id === scope && 'bg-brand-50',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium break-words text-ink">
                        {i.name}
                      </span>
                      <span className="block text-xs text-ink-muted">{i.code}</span>
                    </span>
                    {i.id === scope ? (
                      <Check className="size-4 shrink-0 text-brand-700" aria-hidden />
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Popover>
  );
}
