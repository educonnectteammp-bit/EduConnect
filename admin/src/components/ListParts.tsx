import type { Page } from '@educonnect/api-client';
import {
  Breadcrumbs,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  TableSkeleton,
  TextField,
  type Crumb,
} from '@educonnect/ui';
import type { UseQueryResult } from '@tanstack/react-query';
import { Search, SearchX } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { PAGE_SIZE, problemText } from '../lib/admin';

/** Breadcrumbs + page title, used by every admin page. */
export function AdminHeader({
  crumbs,
  title,
  description,
  actions,
}: {
  crumbs: Crumb[];
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <>
      <Breadcrumbs items={[{ label: 'Dashboard', to: '/' }, ...crumbs]} />
      <PageHeader title={title} description={description} actions={actions} />
    </>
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

  return (
    <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
      <form role="search" onSubmit={submit} className="flex min-w-60 flex-1 items-end gap-2">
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
      {children}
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
      <div className="p-4">
        <ErrorState
          title={`The ${label} could not be loaded`}
          message={problemText(query.error)}
          onRetry={() => void query.refetch()}
        />
      </div>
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

/** Loading / error wrapper for a single query (detail pages, cards). */
export function QueryBlock<T>({
  query,
  label,
  skeleton,
  children,
}: {
  query: UseQueryResult<T>;
  label: string;
  skeleton?: ReactNode;
  children(data: T): ReactNode;
}) {
  if (query.isPending)
    return <>{skeleton ?? <TableSkeleton rows={4} columns={3} label={`Loading ${label}`} />}</>;
  if (query.isError) {
    return (
      <ErrorState
        title={`The ${label} could not be loaded`}
        message={problemText(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return <>{children(query.data)}</>;
}
