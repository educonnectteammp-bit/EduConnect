import type { StudentAttendanceEntry } from '@educonnect/api-client';
import { formatDate } from '@educonnect/screens';
import { Button, Card, CardBody, CardHeader, cx, PanelEmpty } from '@educonnect/ui';
import { CalendarDays, Check, ChevronLeft, ChevronRight, Minus, X } from 'lucide-react';
import { useMemo, useState } from 'react';

type DayState = 'present' | 'absent' | 'leave';
interface Day {
  state: DayState;
  attended: number;
  lectures: number;
}

const STATE = {
  present: { label: 'Present', icon: Check, cell: 'bg-success-soft text-success' },
  absent: { label: 'Absent', icon: X, cell: 'bg-danger-soft text-danger' },
  leave: { label: 'On leave', icon: Minus, cell: 'bg-info-soft text-info' },
} as const;

const WEEKDAYS = [
  ['Mon', 'Monday'],
  ['Tue', 'Tuesday'],
  ['Wed', 'Wednesday'],
  ['Thu', 'Thursday'],
  ['Fri', 'Friday'],
  ['Sat', 'Saturday'],
  ['Sun', 'Sunday'],
] as const;

const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' });

/**
 * The server's day rule (A-198): only lectures that took place count; a day with one
 * attended lecture is a present day, a day with only approved leave is a leave day.
 */
function byDay(history: StudentAttendanceEntry[]) {
  const days = new Map<string, Day>();
  const taken = history.filter((h) => ['submitted', 'locked'].includes(h.session_status));
  for (const h of taken) {
    const day = days.get(h.session_date) ?? { state: 'leave', attended: 0, lectures: 0 };
    day.lectures += 1;
    if (h.status === 'present') day.attended += 1;
    if (day.attended > 0) day.state = 'present';
    else if (h.status === 'absent') day.state = 'absent';
    days.set(h.session_date, day);
  }
  return days;
}

/** Day-by-day attendance of one month, from the lectures in the history below it. */
export function AttendanceCalendar({ history }: { history: StudentAttendanceEntry[] }) {
  const days = useMemo(() => byDay(history), [history]);
  const months = useMemo(
    () => [...new Set([...days.keys()].map((d) => d.slice(0, 7)))].sort(),
    [days],
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const at = chosen && months.includes(chosen) ? months.indexOf(chosen) : months.length - 1;
  const month = months[at];

  if (!month) {
    return (
      <Card>
        <CardHeader title="Day by day" icon={CalendarDays} tone="accent" />
        <PanelEmpty>Days appear here once lectures are marked.</PanelEmpty>
      </Card>
    );
  }
  const [year, number] = month.split('-').map(Number) as [number, number];
  const first = new Date(year, number - 1, 1);
  const length = new Date(year, number, 0).getDate();
  const before = (first.getDay() + 6) % 7;
  const cells: (number | null)[] = [
    ...Array.from({ length: before }, () => null),
    ...Array.from({ length }, (_, i) => i + 1),
  ];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  const inMonth = [...days].filter(([d]) => d.startsWith(month)).map(([, day]) => day.state);
  const count = (state: DayState) => inMonth.filter((s) => s === state).length;

  return (
    <Card>
      <CardHeader
        title="Day by day"
        icon={CalendarDays}
        tone="accent"
        actions={
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="px-2"
              aria-label="Earlier month"
              disabled={at <= 0}
              onClick={() => setChosen(months[at - 1] ?? null)}
            >
              <ChevronLeft className="size-5" aria-hidden />
            </Button>
            <p className="min-w-32 text-center text-sm font-semibold text-ink" aria-live="polite">
              {monthName.format(first)}
            </p>
            <Button
              variant="ghost"
              size="sm"
              className="px-2"
              aria-label="Later month"
              disabled={at >= months.length - 1}
              onClick={() => setChosen(months[at + 1] ?? null)}
            >
              <ChevronRight className="size-5" aria-hidden />
            </Button>
          </div>
        }
      />
      <CardBody>
        <table className="w-full table-fixed border-separate border-spacing-1 text-center">
          <caption className="sr-only">Attendance in {monthName.format(first)}</caption>
          <thead>
            <tr>
              {WEEKDAYS.map(([short, full]) => (
                <th key={short} scope="col" className="pb-1 text-xs font-medium text-ink-muted">
                  <abbr title={full} className="no-underline">
                    {short}
                  </abbr>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week, w) => (
              <tr key={w}>
                {week.map((d, i) => {
                  if (d === null) return <td key={i} />;
                  const date = `${month}-${String(d).padStart(2, '0')}`;
                  const day = days.get(date);
                  if (!day) {
                    return (
                      <td key={i} className="h-12 rounded-control text-sm text-ink-faint">
                        {d}
                      </td>
                    );
                  }
                  const { label, icon: Icon, cell } = STATE[day.state];
                  const text = `${formatDate(date)}: ${label.toLowerCase()}, ${day.attended} of ${day.lectures} lecture${day.lectures === 1 ? '' : 's'} attended`;
                  return (
                    <td key={i} title={text} className={cx('h-12 rounded-control', cell)}>
                      <span aria-hidden className="flex flex-col items-center leading-none">
                        <span className="text-sm font-semibold">{d}</span>
                        <Icon className="mt-1 size-3.5" strokeWidth={2.75} />
                      </span>
                      <span className="sr-only">{text}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink-muted">
          {(Object.keys(STATE) as DayState[]).map((state) => {
            const { label, icon: Icon, cell } = STATE[state];
            return (
              <li key={state} className="flex items-center gap-2">
                <span
                  className={cx('flex size-6 items-center justify-center rounded-md', cell)}
                  aria-hidden
                >
                  <Icon className="size-3.5" strokeWidth={2.75} />
                </span>
                {label}: <span className="font-semibold text-ink tabular-nums">{count(state)}</span>
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}
