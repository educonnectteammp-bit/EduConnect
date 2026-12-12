import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';
import { cx } from '../utils/cx';
import { Button } from './Button';

/**
 * Data table that scrolls horizontally inside its container on small screens. The
 * wrapper is positioned (so visually hidden cells stay inside it) and has inline-size
 * containment (so a wide table cannot widen grid or flex parents and the page).
 * `fit` drops the minimum width, for tables whose cells already reflow on phones.
 */
export function Table({
  caption,
  className,
  fit = false,
  children,
}: {
  caption?: ReactNode;
  className?: string;
  fit?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx('relative w-full overflow-x-auto [contain:inline-size]', className)}>
      <table
        className={cx(
          'w-full border-collapse text-left text-sm',
          fit ? 'min-w-0' : 'min-w-[36rem]',
        )}
      >
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        {children}
      </table>
    </div>
  );
}

export function Th({ className, ...rest }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      className={cx(
        'border-b border-line bg-subtle/60 px-4 py-2.5 text-xs font-semibold tracking-wide text-ink-muted uppercase',
        className,
      )}
      {...rest}
    />
  );
}

export interface SortableThProps {
  /** API sort key for this column, e.g. "name". */
  column: string;
  /** Current sort: "name" (ascending) or "-name" (descending). */
  sort: string;
  onSort(sort: string): void;
  children: ReactNode;
  className?: string;
}

/** Column header that sorts the table; announces the direction with aria-sort. */
export function SortableTh({ column, sort, onSort, children, className }: SortableThProps) {
  const active = sort.replace(/^-/, '') === column;
  const descending = active && sort.startsWith('-');
  const Icon = !active ? ArrowUpDown : descending ? ArrowDown : ArrowUp;
  return (
    <Th
      aria-sort={active ? (descending ? 'descending' : 'ascending') : 'none'}
      className={className}
    >
      <button
        type="button"
        onClick={() => onSort(active && !descending ? `-${column}` : column)}
        className="inline-flex items-center gap-1 uppercase hover:text-ink"
      >
        {children}
        <Icon className={active ? 'size-3.5 text-ink' : 'size-3.5 text-ink-faint'} aria-hidden />
      </button>
    </Th>
  );
}

export function Td({ className, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cx('border-b border-line px-4 py-3 align-middle', className)} {...rest} />;
}

export function Tr({ className, ...rest }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cx('hover:bg-subtle/40', className)} {...rest} />;
}

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange(page: number): void;
}

export function Pagination({ page, pageSize, total, onPageChange }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm text-ink-muted"
    >
      <p>{total === 0 ? 'No results' : `Showing ${first}–${last} of ${total}`}</p>
      <div className="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          Previous page
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= pages}
          onClick={() => onPageChange(page + 1)}
        >
          Next page
        </Button>
      </div>
    </nav>
  );
}
