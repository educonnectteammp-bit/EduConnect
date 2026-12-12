/**
 * Small charts for the Analytics screen (Phase 10), in the style of AttendanceTrend:
 * plain HTML bars, one series in the brand colour, recessive axes, a tooltip on
 * hover and keyboard focus, and a table view with the same numbers. Success and
 * failure use the status colours, always with a label and a legend.
 */
import { Button, EmptyState, Table, Td, Th, Tr } from '@educonnect/ui';
import { BarChart3 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

export interface Datum {
  key: string;
  /** Short axis or row label. */
  label: string;
  value: number | null;
  /** The value as text (₹1,200 or 82.5%). */
  display: string;
  /** Extra line in the tooltip and the table. */
  detail?: string;
}

function Empty({ title, description }: { title: string; description: string }) {
  return (
    <EmptyState
      icon={<BarChart3 className="size-5" aria-hidden />}
      title={title}
      description={description}
    />
  );
}

function Tooltip({ datum, title }: { datum: Datum; title?: string }) {
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 w-max max-w-56 -translate-x-1/2 rounded-control border border-line bg-surface px-3 py-2 text-xs shadow-overlay"
    >
      <p className="text-sm font-semibold text-ink tabular-nums">{datum.display}</p>
      <p className="text-ink-muted">{title ?? datum.label}</p>
      {datum.detail ? <p className="text-ink-muted tabular-nums">{datum.detail}</p> : null}
    </div>
  );
}

function DataTable({
  caption,
  data,
  labelHeader,
  valueHeader,
}: {
  caption: string;
  data: Datum[];
  labelHeader: string;
  valueHeader: string;
}) {
  const details = data.some((d) => d.detail);
  return (
    <Table caption={caption}>
      <thead>
        <tr>
          <Th>{labelHeader}</Th>
          <Th className="text-right">{valueHeader}</Th>
          {details ? <Th>Details</Th> : null}
        </tr>
      </thead>
      <tbody>
        {data.map((d) => (
          <Tr key={d.key}>
            <Td>{d.label}</Td>
            <Td className="text-right tabular-nums">{d.display}</Td>
            {details ? <Td className="text-ink-muted">{d.detail ?? ''}</Td> : null}
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

function TableToggle({
  asTable,
  onToggle,
  children,
}: {
  asTable: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
      <span className="inline-flex items-center gap-2">{children}</span>
      <Button variant="ghost" size="sm" onClick={onToggle}>
        {asTable ? 'Show chart' : 'Show table'}
      </Button>
    </div>
  );
}

/**
 * Columns over time (weeks, months). `max` fixes the scale (100 for percentages);
 * otherwise the largest value is the top. An optional dashed reference line.
 */
export function ColumnChart({
  name,
  data,
  max,
  reference,
  labelHeader,
  valueHeader,
  empty,
}: {
  name: string;
  data: Datum[];
  max?: number;
  reference?: { value: number; label: string };
  labelHeader: string;
  valueHeader: string;
  empty: { title: string; description: string };
}) {
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const values = data.map((d) => d.value).filter((v): v is number => v !== null);
  if (values.length === 0) return <Empty {...empty} />;
  const top = max ?? Math.max(...values, 1);
  const pct = (v: number) => Math.min(100, (v / top) * 100);
  const every = Math.max(1, Math.ceil(data.length / 8));

  return (
    <div>
      <TableToggle asTable={asTable} onToggle={() => setAsTable((v) => !v)}>
        {reference ? (
          <>
            <span
              aria-hidden
              className="inline-block w-5 border-t-2 border-dashed border-ink-faint"
            />
            {reference.label}
          </>
        ) : null}
      </TableToggle>
      {asTable ? (
        <DataTable caption={name} data={data} labelHeader={labelHeader} valueHeader={valueHeader} />
      ) : (
        <div>
          <div
            role="list"
            aria-label={name}
            className="relative flex h-44 items-end gap-0.5 border-b border-line-strong"
          >
            <div aria-hidden className="absolute inset-x-0 top-0 border-t border-line" />
            <div aria-hidden className="absolute inset-x-0 top-1/2 border-t border-line" />
            {reference ? (
              <div
                aria-hidden
                className="absolute inset-x-0 z-10 border-t-2 border-dashed border-ink-faint"
                style={{ bottom: `${pct(reference.value)}%` }}
              />
            ) : null}
            {data.map((d, index) => (
              <div
                key={d.key}
                role="listitem"
                className="relative flex h-full min-w-0 flex-1 items-end justify-center"
              >
                <button
                  type="button"
                  aria-label={`${d.label}: ${d.display}${d.detail ? ` (${d.detail})` : ''}`}
                  onPointerEnter={() => setActive(index)}
                  onPointerLeave={() => setActive((a) => (a === index ? null : a))}
                  onFocus={() => setActive(index)}
                  onBlur={() => setActive((a) => (a === index ? null : a))}
                  className="flex h-full w-full items-end justify-center rounded-sm focus-visible:outline-2"
                >
                  {d.value === null ? (
                    <span aria-hidden className="mb-1 h-1 w-1 rounded-full bg-line-strong" />
                  ) : (
                    <span
                      aria-hidden
                      className={`block w-full max-w-8 rounded-t-[4px] ${
                        active === index ? 'bg-brand-500' : 'bg-brand-600'
                      }`}
                      style={{ height: `${Math.max(pct(d.value), 1)}%` }}
                    />
                  )}
                </button>
                {active === index ? <Tooltip datum={d} /> : null}
              </div>
            ))}
          </div>
          <div aria-hidden className="mt-1.5 flex gap-0.5 text-[11px] text-ink-faint">
            {data.map((d, index) => (
              <span key={d.key} className="min-w-0 flex-1 truncate text-center">
                {(data.length - 1 - index) % every === 0 ? d.label : ''}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Ranked horizontal bars, each row labelled with its value. */
export function BarList({
  name,
  data,
  max,
  labelHeader,
  valueHeader,
  empty,
}: {
  name: string;
  data: Datum[];
  max?: number;
  labelHeader: string;
  valueHeader: string;
  empty: { title: string; description: string };
}) {
  const [active, setActive] = useState<string | null>(null);
  const [asTable, setAsTable] = useState(false);
  if (!data.length) return <Empty {...empty} />;
  const top = max ?? Math.max(...data.map((d) => d.value ?? 0), 1);
  return (
    <div>
      <TableToggle asTable={asTable} onToggle={() => setAsTable((v) => !v)} />
      {asTable ? (
        <DataTable caption={name} data={data} labelHeader={labelHeader} valueHeader={valueHeader} />
      ) : (
        <ul aria-label={name} className="space-y-2.5">
          {data.map((d) => (
            <li
              key={d.key}
              tabIndex={0}
              aria-label={`${d.label}: ${d.display}${d.detail ? ` (${d.detail})` : ''}`}
              onPointerEnter={() => setActive(d.key)}
              onPointerLeave={() => setActive((a) => (a === d.key ? null : a))}
              onFocus={() => setActive(d.key)}
              onBlur={() => setActive((a) => (a === d.key ? null : a))}
              className="relative rounded-sm focus-visible:outline-2"
            >
              <div aria-hidden className="mb-1 flex justify-between gap-3 text-xs">
                <span className="truncate text-ink">{d.label}</span>
                <span className="shrink-0 font-medium text-ink tabular-nums">{d.display}</span>
              </div>
              <div aria-hidden className="h-2 rounded-full bg-subtle">
                <div
                  className={`h-2 rounded-full ${active === d.key ? 'bg-brand-500' : 'bg-brand-600'}`}
                  style={{
                    width: `${d.value ? Math.max((d.value / top) * 100, 1) : 0}%`,
                  }}
                />
              </div>
              {active === d.key && d.detail ? <Tooltip datum={d} /> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface SplitRow {
  key: string;
  label: string;
  parts: { key: string; label: string; value: number }[];
}

const PART_CLASS: Record<string, string> = {
  sent: 'bg-success',
  failed: 'bg-danger',
  pending: 'bg-warning',
  skipped: 'bg-line-strong',
};

/**
 * One stacked bar per row (email, WhatsApp) split by outcome. Status colours with a
 * legend, and the counts written under each bar, so colour is never the only cue.
 */
export function SplitBars({ name, rows }: { name: string; rows: SplitRow[] }) {
  const [active, setActive] = useState<string | null>(null);
  const legend = rows[0]?.parts ?? [];
  if (rows.every((r) => r.parts.every((p) => p.value === 0))) {
    return (
      <Empty
        title="No messages in this period"
        description="Emails and WhatsApp messages appear here once they are sent."
      />
    );
  }
  return (
    <div>
      <ul aria-hidden className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
        {legend.map((p) => (
          <li key={p.key} className="inline-flex items-center gap-1.5">
            <span className={`inline-block size-2.5 rounded-sm ${PART_CLASS[p.key] ?? ''}`} />
            {p.label}
          </li>
        ))}
      </ul>
      <ul aria-label={name} className="space-y-4">
        {rows.map((row) => {
          const total = row.parts.reduce((sum, p) => sum + p.value, 0);
          return (
            <li key={row.key}>
              <div className="mb-1 flex justify-between text-xs">
                <span className="font-medium text-ink">{row.label}</span>
                <span className="text-ink-muted tabular-nums">{total} messages</span>
              </div>
              <div className="flex h-3 gap-0.5 overflow-visible rounded-full bg-subtle">
                {row.parts
                  .filter((p) => p.value > 0)
                  .map((p) => {
                    const id = `${row.key}-${p.key}`;
                    return (
                      <div
                        key={p.key}
                        tabIndex={0}
                        aria-label={`${row.label}, ${p.label}: ${p.value}`}
                        onPointerEnter={() => setActive(id)}
                        onPointerLeave={() => setActive((a) => (a === id ? null : a))}
                        onFocus={() => setActive(id)}
                        onBlur={() => setActive((a) => (a === id ? null : a))}
                        className={`relative h-3 first:rounded-l-full last:rounded-r-full focus-visible:outline-2 ${PART_CLASS[p.key] ?? ''}`}
                        style={{ width: `${(p.value / total) * 100}%` }}
                      >
                        {active === id ? (
                          <Tooltip
                            datum={{
                              key: id,
                              label: p.label,
                              value: p.value,
                              display: String(p.value),
                              detail: `${Math.round((p.value / total) * 1000) / 10}% of ${row.label.toLowerCase()}`,
                            }}
                          />
                        ) : null}
                      </div>
                    );
                  })}
              </div>
              <p className="mt-1 text-xs text-ink-muted tabular-nums">
                {row.parts.map((p) => `${p.label} ${p.value}`).join(' · ')}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
