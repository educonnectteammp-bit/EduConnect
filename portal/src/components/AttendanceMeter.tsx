import { Badge, cx, type Tone } from '@educonnect/ui';
import { attendanceLabel, attendanceTone } from '../lib/portal';

const BAR: Record<Tone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  neutral: 'bg-line-strong',
};

/** A horizontal meter with a marker at the required percentage. */
export function AttendanceMeter({
  percentage,
  threshold,
  short,
  label,
  size = 'md',
}: {
  percentage: number | null;
  threshold: number;
  short: boolean;
  label: string;
  size?: 'sm' | 'md';
}) {
  const tone = attendanceTone(percentage, threshold, short);
  const value = percentage ?? 0;
  return (
    <div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percentage ?? undefined}
        aria-valuetext={
          percentage === null
            ? 'No attendance counted yet'
            : `${percentage}%, required ${threshold}%. ${attendanceLabel(percentage, threshold, short)}`
        }
        className={cx(
          'relative w-full overflow-hidden rounded-full bg-subtle',
          size === 'md' ? 'h-2.5' : 'h-1.5',
        )}
      >
        <div
          className={cx('h-full rounded-full fresh:reveal-x', BAR[tone])}
          style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
        />
        <div
          aria-hidden
          className="absolute inset-y-0 w-0.5 bg-ink/60"
          style={{ left: `${threshold}%` }}
        />
      </div>
    </div>
  );
}

const RING: Record<Tone, string> = {
  success: 'stroke-success',
  warning: 'stroke-warning',
  danger: 'stroke-danger',
  info: 'stroke-info',
  neutral: 'stroke-line-strong',
};

/** The overall percentage as a ring, with a mark at the required percentage. */
export function AttendanceRing({
  percentage,
  threshold,
  short,
  label,
}: {
  percentage: number | null;
  threshold: number;
  short: boolean;
  label: string;
}) {
  const radius = 56;
  const round = 2 * Math.PI * radius;
  const value = Math.min(100, Math.max(0, percentage ?? 0));
  const angle = (threshold / 100) * 360;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percentage ?? undefined}
      aria-valuetext={
        percentage === null
          ? 'No attendance counted yet'
          : `${percentage}%, required ${threshold}%. ${attendanceLabel(percentage, threshold, short)}`
      }
      className="relative size-40 shrink-0"
    >
      <svg viewBox="0 0 128 128" className="size-full" aria-hidden>
        <circle cx="64" cy="64" r={radius} fill="none" strokeWidth="10" className="stroke-subtle" />
        {value > 0 ? (
          <circle
            cx="64"
            cy="64"
            r={radius}
            fill="none"
            strokeWidth="10"
            strokeLinecap={value < 100 ? 'round' : 'butt'}
            strokeDasharray={`${(value / 100) * round} ${round}`}
            transform="rotate(-90 64 64)"
            className={cx('fresh:reveal-ring', RING[attendanceTone(percentage, threshold, short)])}
          />
        ) : null}
        <line
          x1="64"
          x2="64"
          y1="1"
          y2="15"
          strokeWidth="2.5"
          strokeLinecap="round"
          transform={`rotate(${angle} 64 64)`}
          className="stroke-ink"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <p className="text-[1.625rem] leading-8 font-semibold tracking-tight text-ink tabular-nums">
          {percentage === null ? '–' : `${percentage}%`}
        </p>
        <p className="mt-0.5 text-xs text-ink-muted">required {threshold}%</p>
      </div>
    </div>
  );
}

export function AttendanceBadge({
  percentage,
  threshold,
  short,
}: {
  percentage: number | null;
  threshold: number;
  short: boolean;
}) {
  return (
    <Badge tone={attendanceTone(percentage, threshold, short)} dot>
      {attendanceLabel(percentage, threshold, short)}
    </Badge>
  );
}
