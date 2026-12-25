import { useId, type ReactNode } from 'react';
import { cx } from '../utils/cx';

/** One choice out of a few in a form: each option is a small card, the chosen one tinted. */
export function RadioGroup<Value extends string>({
  legend,
  hideLegend = false,
  required = false,
  hint,
  error,
  options,
  value,
  disabled,
  stacked = false,
  onChange,
}: {
  legend: ReactNode;
  hideLegend?: boolean;
  required?: boolean;
  hint?: ReactNode;
  error?: string | null;
  options: readonly { value: Value; label: ReactNode; hint?: ReactNode }[];
  value: Value | null | undefined;
  disabled?: boolean;
  /** One option per line, for options with an explanation. */
  stacked?: boolean;
  onChange(value: Value): void;
}) {
  const name = useId();
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-2"
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${name}-error` : undefined}
    >
      <legend className={hideLegend ? 'sr-only' : 'mb-2 text-sm font-medium text-ink'}>
        {legend}
        {required ? <span className="text-danger"> *</span> : null}
      </legend>
      {hint ? <p className="text-sm text-ink-muted">{hint}</p> : null}
      <div className={cx('flex gap-2', stacked ? 'flex-col' : 'flex-wrap')}>
        {options.map((o) => (
          <label
            key={o.value}
            className={cx(
              'inline-flex min-h-11 cursor-pointer gap-3 rounded-control border border-line-strong/50 bg-surface px-4 text-sm text-ink transition-colors hover:bg-subtle has-checked:border-brand-300 has-checked:bg-brand-50 has-disabled:cursor-not-allowed has-disabled:opacity-70',
              o.hint ? 'items-start py-3' : 'items-center py-2',
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              disabled={disabled}
              onChange={() => onChange(o.value)}
              className={cx('shrink-0', o.hint ? 'mt-px' : undefined)}
            />
            <span className="min-w-0">
              <span className={o.hint ? 'font-medium' : undefined}>{o.label}</span>
              {o.hint ? <span className="block text-ink-muted">{o.hint}</span> : null}
            </span>
          </label>
        ))}
      </div>
      {error ? (
        <p
          id={`${name}-error`}
          role="alert"
          className="animate-rise text-xs font-medium text-danger"
        >
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
