import type { SearchHit } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { formatDateTime } from '@educonnect/screens';
import { Button, Spinner } from '@educonnect/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Building2, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { problemText } from '../lib/admin';
import { setInstitutionScope, useInstitutionScope } from '../lib/institutionScope';

/** Closes a popover on Escape (returning focus) and on a click outside. */
function useDismiss(
  open: boolean,
  close: () => void,
  root: React.RefObject<HTMLElement | null>,
  focusBack?: React.RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
        focusBack?.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close, root, focusBack]);
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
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
        className="h-10 w-full rounded-control border border-line-strong bg-surface pr-3 pl-9 text-sm text-ink placeholder:text-ink-faint focus:border-brand-600 focus:outline-none"
      />
      {showPanel ? (
        <div className="absolute inset-x-0 z-40 mt-2 max-h-96 overflow-y-auto rounded-card border border-line bg-surface py-1 shadow-overlay">
          {results.isPending || (results.isFetching && !results.data) ? (
            <div className="flex justify-center p-4">
              <Spinner label="Searching" />
            </div>
          ) : results.isError ? (
            <p className="px-4 py-3 text-sm text-danger">{problemText(results.error)}</p>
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

function Popover({
  label,
  icon,
  badge,
  children,
  width = 'w-80',
}: {
  label: string;
  icon: ReactNode;
  badge?: ReactNode;
  children(close: () => void): ReactNode;
  width?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useDismiss(open, () => setOpen(false), root, button);
  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="relative flex size-10 items-center justify-center rounded-control text-ink-muted hover:bg-subtle hover:text-ink"
      >
        {icon}
        {badge}
      </button>
      {open ? (
        <div
          id={panelId}
          className={`absolute right-0 z-40 mt-2 ${width} max-w-[calc(100vw-1rem)] rounded-card border border-line bg-surface shadow-overlay`}
        >
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  );
}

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
      icon={<Bell className="size-5" aria-hidden />}
      badge={
        unread ? (
          <span
            aria-hidden
            className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-danger-solid px-1 text-[10px] leading-4 font-semibold text-white"
          >
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null
      }
    >
      {() => (
        <>
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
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
            <div className="flex justify-center p-4">
              <Spinner label="Loading notifications" />
            </div>
          ) : inbox.isError ? (
            <p className="px-4 py-3 text-sm text-danger">{problemText(inbox.error)}</p>
          ) : inbox.data.items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-ink-muted">
              You have no notifications.
            </p>
          ) : (
            <ul className="max-h-96 divide-y divide-line overflow-y-auto">
              {inbox.data.items.map((n) => (
                <li key={n.id} className={`px-4 py-3 ${n.read_at ? '' : 'bg-brand-50/40'}`}>
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium text-ink">
                      {n.read_at ? null : <span className="sr-only">Unread: </span>}
                      {n.title}
                    </p>
                    {n.read_at ? null : (
                      <button
                        type="button"
                        onClick={() => markRead.mutate(n.id)}
                        className="shrink-0 text-xs font-medium text-brand-700 hover:underline"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-ink-muted">{n.body}</p>
                  <p className="mt-1 text-[11px] text-ink-faint">{formatDateTime(n.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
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
      icon={<Building2 className="size-5" aria-hidden />}
      badge={
        scope ? null : (
          <span aria-hidden className="absolute top-2 right-2 size-2 rounded-full bg-warning" />
        )
      }
      width="w-72"
    >
      {(close) => (
        <>
          <p className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">
            Working on
          </p>
          {institutions.isPending ? (
            <div className="flex justify-center p-4">
              <Spinner label="Loading colleges" />
            </div>
          ) : institutions.isError ? (
            <p className="px-4 py-3 text-sm text-danger">{problemText(institutions.error)}</p>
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
                    className={`flex w-full flex-col px-4 py-2 text-left hover:bg-subtle ${i.id === scope ? 'bg-brand-50' : ''}`}
                  >
                    <span className="text-sm font-medium text-ink">{i.name}</span>
                    <span className="text-xs text-ink-muted">{i.code}</span>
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
