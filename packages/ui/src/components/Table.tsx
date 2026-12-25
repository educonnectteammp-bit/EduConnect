import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import {
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type ReactNode,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
} from 'react';
import { cx } from '../utils/cx';
import { Button } from './Button';

/** Wider tables (month grids, result sheets) read better scrolled sideways than stacked. */
const MAX_STACKED_COLUMNS = 10;

/**
 * Prepares a table for the stacked view (theme.css, `[data-stack]`): every cell
 * gets its column heading as `data-label`, and rows and cells get explicit roles,
 * because `display: block` would otherwise drop them for screen readers.
 */
function labelCells(root: HTMLElement) {
  const table = root.querySelector('table');
  const heads = table?.tHead?.rows.length === 1 ? [...table.tHead.rows[0]!.cells] : [];
  const stack =
    heads.length > 1 && heads.length <= MAX_STACKED_COLUMNS && heads.every((h) => h.colSpan === 1);
  root.toggleAttribute('data-stack', stack);
  if (!table || !stack) return;
  table.setAttribute('role', 'table');
  for (const section of [table.tHead, ...table.tBodies, table.tFoot]) {
    section?.setAttribute('role', 'rowgroup');
  }
  for (const head of heads) head.setAttribute('role', 'columnheader');
  for (const row of table.rows) {
    row.setAttribute('role', 'row');
    if (row.parentElement === table.tHead) continue;
    let column = 0;
    for (const cell of row.cells) {
      cell.setAttribute('role', cell.tagName === 'TH' ? 'rowheader' : 'cell');
      const label = cell.colSpan === 1 ? (heads[column]?.textContent?.trim() ?? '') : '';
      if (cell.dataset.label !== label) cell.dataset.label = label;
      column += cell.colSpan;
    }
  }
}

/**
 * Data table. In a narrow space (phones, half-width cards) each row becomes a small card
 * with its column headings as labels; wide grids scroll sideways inside their container
 * instead. The wrapper is positioned (so visually hidden cells stay inside it) and is a
 * size container (so a wide table cannot widen grid or flex parents and the page).
 * `fit` drops the minimum width and the stacking, for tables whose cells already reflow.
 * Give a cell `data-wide` when its form controls name themselves: stacked, it then uses the
 * whole width and repeats no heading.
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
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || fit) return;
    labelCells(element);
    // Rows can change without this component rendering again (a row's own state).
    const observer = new MutationObserver(() => labelCells(element));
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [fit]);
  return (
    <div
      ref={root}
      className={cx('@container/table relative w-full animate-fade overflow-x-auto', className)}
    >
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
        'border-b border-line bg-subtle/70 px-4 py-3 text-xs font-semibold text-ink-muted first:pl-5 last:pr-5',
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
        className="inline-flex items-center gap-1 rounded-sm hover:text-ink max-sm:min-h-9 pointer-coarse:min-h-11"
      >
        {children}
        <Icon className={active ? 'size-3.5 text-ink' : 'size-3.5 text-ink-faint'} aria-hidden />
      </button>
    </Th>
  );
}

export function Td({ className, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cx(
        'border-b border-line/70 px-4 py-3.5 align-middle first:pl-5 last:pr-5',
        className,
      )}
      {...rest}
    />
  );
}

export function Tr({ className, ...rest }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cx('transition-colors hover:bg-subtle/50', className)} {...rest} />;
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
      className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm text-ink-muted"
    >
      <p>{total === 0 ? 'No results' : `Showing ${first}–${last} of ${total}`}</p>
      <div className="flex flex-wrap gap-2">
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
