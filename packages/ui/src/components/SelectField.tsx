import { forwardRef, useId, type ReactNode, type SelectHTMLAttributes } from 'react';
import { cx } from '../utils/cx';

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: ReactNode;
  options: { value: string; label: string }[];
  /** Adds a first, empty option (e.g. "All departments" or "Choose a course"). */
  placeholder?: string;
  hint?: ReactNode;
  error?: string | string[] | null;
}

export const SelectField = forwardRef<HTMLSelectElement, SelectFieldProps>(function SelectField(
  { label, options, placeholder, hint, error, id, className, ...rest },
  ref,
) {
  const autoId = useId();
  const selectId = id ?? autoId;
  const messages = Array.isArray(error) ? error : error ? [error] : [];
  const describedBy = [
    hint ? `${selectId}-hint` : null,
    messages.length ? `${selectId}-error` : null,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={selectId} className="text-sm font-medium text-ink">
        {label}
      </label>
      <select
        ref={ref}
        id={selectId}
        aria-invalid={messages.length ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={cx(
          'h-11 w-full rounded-control border bg-surface px-3 text-base text-ink sm:h-10 sm:text-sm',
          'disabled:cursor-not-allowed disabled:bg-subtle',
          messages.length ? 'border-danger' : 'border-line-strong focus:border-brand-600',
        )}
        {...rest}
      >
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint ? (
        <p id={`${selectId}-hint`} className="text-xs text-ink-muted">
          {hint}
        </p>
      ) : null}
      {messages.length ? (
        <p id={`${selectId}-error`} className="text-xs font-medium text-danger">
          {messages.join(' ')}
        </p>
      ) : null}
    </div>
  );
});
