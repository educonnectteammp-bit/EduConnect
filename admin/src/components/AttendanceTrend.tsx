import type { DashboardStats } from '@educonnect/api-client';
import { Button, EmptyState, Table, Td, Th, Tr } from '@educonnect/ui';
import { BarChart3 } from 'lucide-react';
import { useState } from 'react';

type Point = DashboardStats['attendance_trend'][number];

const dayLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'short' });

function asDate(value: string) {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

function percent(point: Point): number | null {
  return point.marked > 0 ? Math.round((point.present / point.marked) * 1000) / 10 : null;
}

/**
 * Daily attendance (present ÷ marked) for the recent days the API returns.
 * One series in the brand colour, a dashed line at the institution's threshold,
 * a tooltip on hover and keyboard focus, and a table view with the same numbers.
 */
export function AttendanceTrend({
  points,
  threshold,
  tall = false,
}: {
  points: Point[];
  threshold: number;
  /** More height, beside a long card. */
  tall?: boolean;
}) {
  const height = tall ? 'h-48 xl:h-72' : 'h-48';
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const marked = points.filter((p) => p.marked > 0);

  if (marked.length === 0) {
    return (
      <EmptyState
        icon={<BarChart3 className="size-5" aria-hidden />}
        title="No attendance marked yet"
        description="The chart fills in as teachers mark attendance."
      />
    );
  }

  return (
    <div className="px-5 pt-2 pb-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden
            className="inline-block w-5 border-t-2 border-dashed border-ink-faint"
          />
          {threshold}% minimum attendance
        </span>
        <Button variant="ghost" size="sm" onClick={() => setAsTable((v) => !v)}>
          {asTable ? 'Show chart' : 'Show table'}
        </Button>
      </div>

      {asTable ? (
        <Table caption="Daily attendance">
          <thead>
            <tr>
              <Th>Date</Th>
              <Th className="text-right">Present</Th>
              <Th className="text-right">Marked</Th>
              <Th className="text-right">Attendance</Th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => {
              const value = percent(point);
              return (
                <Tr key={point.date}>
                  <Td>
                    {weekday.format(asDate(point.date))}, {dayLabel.format(asDate(point.date))}
                  </Td>
                  <Td className="text-right tabular-nums">{point.present}</Td>
                  <Td className="text-right tabular-nums">{point.marked}</Td>
                  <Td className="text-right tabular-nums">
                    {value === null ? 'Not marked' : `${value}%`}
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      ) : (
        <div className="flex flex-wrap gap-2">
          {/* y axis: recessive, three ticks */}
          <div
            aria-hidden
            className={`relative w-9 shrink-0 text-right text-[11px] text-ink-faint tabular-nums ${height}`}
          >
            <span className="absolute top-0 right-0 -translate-y-1/2">100%</span>
            <span className="absolute top-1/2 right-0 -translate-y-1/2">50%</span>
            <span className="absolute right-0 bottom-0 translate-y-1/2">0%</span>
          </div>
          <div className="min-w-0 flex-1">
            <div
              role="list"
              aria-label="Daily attendance"
              className={`relative flex items-end border-b border-line-strong ${height}`}
            >
              <div aria-hidden className="absolute inset-x-0 top-0 border-t border-line" />
              <div aria-hidden className="absolute inset-x-0 top-1/2 border-t border-line" />
              <div
                aria-hidden
                className="absolute inset-x-0 z-10 border-t-2 border-dashed border-ink-faint"
                style={{ bottom: `${threshold}%` }}
              />
              {points.map((point, index) => {
                const value = percent(point);
                const label = `${weekday.format(asDate(point.date))} ${dayLabel.format(asDate(point.date))}`;
                const description =
                  value === null
                    ? `${label}: not marked`
                    : `${label}: ${value}% (${point.present} of ${point.marked} present)`;
                return (
                  <div
                    key={point.date}
                    role="listitem"
                    className="relative flex h-full min-w-0 flex-1 items-end justify-center px-px"
                  >
                    <button
                      type="button"
                      aria-label={description}
                      onPointerEnter={() => setActive(index)}
                      onPointerLeave={() => setActive((a) => (a === index ? null : a))}
                      onFocus={() => setActive(index)}
                      onBlur={() => setActive((a) => (a === index ? null : a))}
                      className="flex h-full w-full items-end justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-0"
                    >
                      {value === null ? (
                        <span aria-hidden className="mb-1 h-1 w-1 rounded-full bg-line-strong" />
                      ) : (
                        <span
                          aria-hidden
                          className={`block w-full max-w-6 rounded-t-[4px] transition-colors fresh:reveal-y ${
                            active === index ? 'bg-brand-700' : 'bg-brand-500'
                          }`}
                          style={{ height: `${Math.max(value, 1)}%` }}
                        />
                      )}
                    </button>
                    {active === index ? (
                      <div
                        role="tooltip"
                        className="pointer-events-none absolute bottom-full z-20 mb-2 w-max max-w-48 rounded-control border border-line bg-surface px-3 py-2 text-xs shadow-overlay"
                      >
                        <p className="text-sm font-semibold text-ink tabular-nums">
                          {value === null ? 'Not marked' : `${value}%`}
                        </p>
                        <p className="text-ink-muted">{label}</p>
                        {value === null ? null : (
                          <p className="text-ink-muted tabular-nums">
                            {point.present} of {point.marked} present
                          </p>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <div aria-hidden className="mt-1.5 flex text-[11px] text-ink-faint">
              {points.map((point, index) => (
                <span key={point.date} className="flex w-0 flex-1 justify-center whitespace-nowrap">
                  {/* label every other day so labels never collide on small screens */}
                  {index % 2 === (points.length - 1) % 2 ? dayLabel.format(asDate(point.date)) : ''}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
