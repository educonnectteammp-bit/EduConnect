import { cx } from '../utils/cx';
import { buttonStyles } from './buttonStyles';

/** Pick one view of a list (all, unread, archived…): a row of pills, one always chosen. */
export function ChoicePills<Value extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange(value: Value): void;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('flex flex-wrap gap-2', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={buttonStyles({ variant: value === o.value ? 'tonal' : 'secondary' })}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
