import type { PortalStudent } from '@educonnect/api-client';
import { divisionLabel } from '@educonnect/screens';
import { Avatar, cx } from '@educonnect/ui';
import { Check } from 'lucide-react';
import { useId, useRef, type KeyboardEvent } from 'react';

/** What the switcher needs; the class is shown when the page knows it. */
type Choice = Pick<PortalStudent, 'id' | 'full_name'> &
  Partial<Pick<PortalStudent, 'division_name' | 'semester_number'>>;

function classLine(s: Choice) {
  if (s.division_name === undefined) return null;
  return s.division_name
    ? `Semester ${s.semester_number} · ${divisionLabel(s.division_name)}`
    : 'Not enrolled this semester';
}

const STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/**
 * Lets a parent with several linked children choose whose information is shown.
 * Only children the server returned are offered; the server checks the choice again.
 * Renders nothing for one student. A radio group: Tab reaches the chosen child, the
 * arrow keys move between children.
 */
export function StudentSwitcher({
  students,
  selected,
  onSelect,
  label = 'Showing information for',
}: {
  students: readonly Choice[];
  selected: string | null;
  onSelect(id: string): void;
  label?: string;
}) {
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  if (students.length < 2) return null;
  const current = Math.max(
    0,
    students.findIndex((s) => s.id === selected),
  );

  function onKeyDown(event: KeyboardEvent) {
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (current + step + students.length) % students.length;
    const student = students[next];
    if (!student) return;
    onSelect(student.id);
    group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  }

  return (
    <div className="mb-6">
      <p className="mb-2 text-xs font-medium text-ink-muted">{label}</p>
      <div
        ref={group}
        role="radiogroup"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="grid grid-cols-1 gap-2 min-[30rem]:grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] sm:gap-3"
      >
        {students.map((s, index) => {
          const active = s.id === selected;
          const line = classLine(s);
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-labelledby={`${id}-${s.id}`}
              aria-describedby={line ? `${id}-${s.id}-class` : undefined}
              tabIndex={index === current ? 0 : -1}
              onClick={() => onSelect(s.id)}
              className={cx(
                'flex min-h-14 min-w-0 items-center gap-2.5 rounded-card border px-3 py-2.5 text-left transition-colors sm:gap-3 sm:px-4',
                active
                  ? 'border-brand-600 bg-brand-50 shadow-card'
                  : 'border-line bg-surface hover:border-brand-200 hover:bg-brand-50/40',
              )}
            >
              <Avatar name={s.full_name} size="sm" />
              <span className="min-w-0 flex-1">
                <span
                  id={`${id}-${s.id}`}
                  className="block text-sm leading-tight font-semibold break-words text-ink"
                >
                  {s.full_name}
                </span>
                {line ? (
                  <span
                    id={`${id}-${s.id}-class`}
                    className="mt-0.5 block text-xs break-words text-ink-muted"
                  >
                    {line}
                  </span>
                ) : null}
              </span>
              <span
                aria-hidden
                className={cx(
                  'flex size-5 shrink-0 items-center justify-center rounded-full',
                  active ? 'bg-brand-solid text-white' : 'border border-line-strong',
                )}
              >
                {active ? <Check className="size-3.5" /> : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
