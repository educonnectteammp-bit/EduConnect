/** Sent and failed messages by channel, for the Analytics screen (Phase 10). */
import { ChartEmpty, ChartTooltip } from '@educonnect/ui';
import { useState } from 'react';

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
      <ChartEmpty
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
              <div className="flex h-3 gap-0.5 overflow-visible rounded-full bg-subtle fresh:reveal-x">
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
                          <ChartTooltip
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
