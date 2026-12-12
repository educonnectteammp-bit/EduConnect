import type { PortalStudent } from '@educonnect/api-client';
import { cx } from '@educonnect/ui';
import { UserRound } from 'lucide-react';

/**
 * Lets a parent with several linked children choose whose information is shown.
 * Only children the server returned are offered; the server checks the choice again.
 * Renders nothing for one student.
 */
export function StudentSwitcher({
  students,
  selected,
  onSelect,
  label = 'Showing information for',
}: {
  students: PortalStudent[];
  selected: string | null;
  onSelect(id: string): void;
  label?: string;
}) {
  if (students.length < 2) return null;
  return (
    <div role="radiogroup" aria-label={label} className="mb-6">
      <p className="mb-2 text-xs font-medium tracking-wide text-ink-faint uppercase">{label}</p>
      <div className="relative flex gap-2 overflow-x-auto pb-1">
        {students.map((s) => {
          const active = s.id === selected;
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onSelect(s.id)}
              className={cx(
                'flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                active
                  ? 'border-brand-600 bg-brand-50 text-brand-800'
                  : 'border-line bg-surface text-ink-muted hover:border-brand-200 hover:text-ink',
              )}
            >
              <span
                aria-hidden
                className={cx(
                  'flex size-6 items-center justify-center rounded-full',
                  active ? 'bg-primary text-on-primary' : 'bg-subtle text-ink-muted',
                )}
              >
                <UserRound className="size-3.5" />
              </span>
              {s.full_name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
