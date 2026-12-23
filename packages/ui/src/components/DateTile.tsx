import { cx } from '../utils/cx';

const eventDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric' });
const eventMonth = new Intl.DateTimeFormat('en-IN', { month: 'short' });

const tones = {
  brand: 'bg-brand-50 text-brand-800',
  accent: 'bg-accent-soft text-accent-ink',
  danger: 'bg-danger-soft text-danger',
};

/** Day and month in a pastel tile. Decorative: the full date is always in the text beside it. */
export function DateTile({ value, tone = 'brand' }: { value: string; tone?: keyof typeof tones }) {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  return (
    <span
      aria-hidden
      className={cx(
        'flex size-12 shrink-0 flex-col items-center justify-center rounded-control leading-none',
        tones[tone],
      )}
    >
      <span className="text-base font-semibold">{eventDay.format(date)}</span>
      <span className="mt-0.5 text-[11px] font-medium">{eventMonth.format(date)}</span>
    </span>
  );
}
