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
          className={cx('h-full rounded-full', BAR[tone])}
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
