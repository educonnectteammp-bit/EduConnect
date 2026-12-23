import { ApiClientError, type AttendanceStatus, type Page } from '@educonnect/api-client';
import {
  Avatar,
  Breadcrumbs,
  Button,
  cx,
  EmptyState,
  ErrorState,
  IconTile,
  PageHeader,
  StatusPage,
  Pagination,
  TableSkeleton,
  TextField,
  type Crumb,
  buttonStyles,
  PHONE_FILTERS,
  EmailText,
} from '@educonnect/ui';
import type { UseQueryResult } from '@tanstack/react-query';
import { Search, SearchX } from 'lucide-react';
import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'react-router';
import { PAGE_SIZE, problemText } from '../lib/admin';
import { ATTENDANCE_STATUSES, STATUS_LABEL } from '../lib/attendance';
import { pageIcon } from '../nav';

/**
 * Breadcrumbs + page title, used by every admin page. A page with its own menu entry
 * repeats the menu's icon; a person's page shows their initials on a soft card.
 */
export function AdminHeader({
  crumbs,
  title,
  description,
  actions,
  person,
  hero = false,
}: {
  crumbs: Crumb[];
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Full name of the person this page is about. */
  person?: string;
  /** Puts the title on the soft card without initials (one exam, form or fee). */
  hero?: boolean;
}) {
  const { pathname } = useLocation();
  const menu = pageIcon(pathname);
  return (
    <>
      <Breadcrumbs items={[{ label: 'Dashboard', to: '/' }, ...crumbs]} />
      <PageHeader
        title={title}
        description={description}
        actions={actions}
        variant={hero || person ? 'hero' : 'plain'}
        leading={
          person ? (
            <Avatar name={person} size="lg" className="max-sm:size-12 max-sm:text-base" />
          ) : menu ? (
            <IconTile icon={menu.icon} tone={menu.tone} size="lg" className="max-sm:hidden" />
          ) : null
        }
      />
    </>
  );
}

/** Views of one page that live in its address (?tab=…), as a row of pills. */
export function LinkTabs<Id extends string>({
  label,
  tabs,
  current,
}: {
  label: string;
  tabs: readonly { id: Id; label: string }[];
  current: Id;
}) {
  return (
    <nav aria-label={label} className="mb-5 flex flex-wrap gap-2">
      {tabs.map((t) => (
        <Link
          key={t.id}
          to={`?tab=${t.id}`}
          replace
          aria-current={current === t.id ? 'page' : undefined}
          className={buttonStyles({ variant: current === t.id ? 'tonal' : 'secondary' })}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** A person in a table: initials, name (a link when they have a page) and one more line. */
export function PersonCell({
  name,
  to,
  detail,
}: {
  name: string | null | undefined;
  to?: string;
  detail?: ReactNode;
}) {
  const shown = name || 'Unknown';
  return (
    <div className="flex items-center gap-3">
      <Avatar name={shown} />
      <div className="min-w-0">
        {to ? (
          <Link to={to} className="font-medium text-ink hover:text-brand-700 hover:underline">
            {shown}
          </Link>
        ) : (
          <p className="font-medium text-ink">{shown}</p>
        )}
        {detail ? (
          <div className="text-xs font-normal break-words text-ink-muted">
            {typeof detail === 'string' ? <EmailText text={detail} /> : detail}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Search box plus optional filters above a table. */
export function ListToolbar({
  label,
  placeholder,
  value,
  onSearch,
  children,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onSearch(value: string): void;
  children?: ReactNode;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSearch(draft);
  }

  // Three or more filters get a row of their own, so none is left alone on a second line.
  const filters = Children.toArray(children).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment
      ? Children.toArray(child.props.children)
      : [child],
  );
  const many = filters.length > 2;
  return (
    <div
      className={cx(
        'flex items-end gap-3 border-b border-line/70 px-5 py-4',
        many ? 'flex-col items-stretch' : cx('flex-wrap', PHONE_FILTERS),
      )}
    >
      <form
        role="search"
        onSubmit={submit}
        className={cx(
          'flex min-w-0 items-end gap-2 max-sm:col-span-full',
          many ? 'w-full' : 'flex-1 basis-80',
        )}
      >
        <TextField
          label={label}
          type="search"
          placeholder={placeholder}
          className="flex-1"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            if (event.target.value === '' && value !== '') onSearch('');
          }}
        />
        <Button
          type="submit"
          variant="secondary"
          leadingIcon={<Search className="size-4" aria-hidden />}
        >
          Search
        </Button>
      </form>
      {many ? (
        <div
          className={cx(
            'items-end gap-3 sm:grid sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] [&>*]:min-w-0',
            PHONE_FILTERS,
          )}
        >
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

/**
 * Loading skeleton, error with retry, empty / no-match states, then the table and
 * its pagination.
 */
export function PagedBody<T>({
  query,
  label,
  columns,
  isFiltered,
  onClear,
  empty,
  onPageChange,
  children,
}: {
  query: UseQueryResult<Page<T>>;
  label: string;
  columns: number;
  isFiltered: boolean;
  onClear(): void;
  empty: ReactNode;
  onPageChange(page: number): void;
  children(items: T[]): ReactNode;
}) {
  if (query.isPending)
    return <TableSkeleton rows={6} columns={columns} label={`Loading ${label}`} />;
  if (query.isError) {
    return (
      <ErrorState
        title={`The ${label} could not be loaded`}
        message={problemText(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (query.data.total === 0) {
    return isFiltered ? (
      <EmptyState
        icon={<SearchX className="size-5" aria-hidden />}
        title={`No ${label} match these filters`}
        description="Check the spelling, or clear the search and filters."
        action={
          <Button variant="secondary" onClick={onClear}>
            Clear filters
          </Button>
        }
      />
    ) : (
      empty
    );
  }
  return (
    <div
      aria-busy={query.isFetching}
      className={query.isPlaceholderData ? 'opacity-60' : undefined}
    >
      {children(query.data.items)}
      <Pagination
        page={query.data.page}
        pageSize={query.data.page_size || PAGE_SIZE}
        total={query.data.total}
        onPageChange={onPageChange}
      />
    </div>
  );
}

/**
 * Loading / error wrapper for a single query (detail pages, cards). When the query is the
 * whole page, `page` gives the title to show until the page can name itself.
 */
export function QueryBlock<T>({
  query,
  label,
  skeleton,
  page,
  children,
}: {
  query: UseQueryResult<T>;
  label: string;
  skeleton?: ReactNode;
  page?: { title: string; crumbs?: Crumb[] };
  children(data: T): ReactNode;
}) {
  const header = page ? (
    <AdminHeader crumbs={[...(page.crumbs ?? []), { label: page.title }]} title={page.title} />
  ) : null;
  if (query.isPending)
    return (
      <>
        {header}
        {skeleton ?? <TableSkeleton rows={4} columns={3} label={`Loading ${label}`} />}
      </>
    );
  if (query.isError) {
    const back = page?.crumbs?.filter((crumb) => crumb.to).at(-1);
    if (back?.to && query.error instanceof ApiClientError && query.error.status === 404) {
      return (
        <StatusPage
          code="404"
          title={`${label.charAt(0).toUpperCase()}${label.slice(1)} not found`}
          description="It may have been removed, or you may not have access to it."
          action={
            <Link to={back.to} className={buttonStyles()}>
              Back to {back.label}
            </Link>
          }
        />
      );
    }
    return (
      <>
        {header}
        <ErrorState
          title={`The ${label} could not be loaded`}
          message={problemText(query.error)}
          onRetry={() => void query.refetch()}
        />
      </>
    );
  }
  return <>{children(query.data)}</>;
}

const COUNT_TONE: Record<AttendanceStatus, string> = {
  present: 'bg-success-soft text-success',
  absent: 'bg-danger-soft text-danger',
  approved_leave: 'bg-info-soft text-info',
};

/** Present, absent and on leave, as three small chips. A zero stays grey. */
export function AttendanceCounts({
  counts,
  className,
}: {
  counts: Record<AttendanceStatus, number>;
  className?: string;
}) {
  return (
    <span className={cx('inline-flex flex-wrap gap-1.5', className)}>
      {ATTENDANCE_STATUSES.map((status) => (
        <span
          key={status}
          className={cx(
            'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
            counts[status] ? COUNT_TONE[status] : 'bg-subtle text-ink-muted',
          )}
        >
          <span className="font-semibold tabular-nums">{counts[status]}</span>{' '}
          {status === 'approved_leave' ? 'on leave' : STATUS_LABEL[status].toLowerCase()}
        </span>
      ))}
    </span>
  );
}
