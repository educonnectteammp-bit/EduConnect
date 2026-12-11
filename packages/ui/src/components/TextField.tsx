import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cx } from '../utils/cx';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /** Visible label (always shown; placeholders are only for format hints). */
  label: ReactNode;
  hint?: ReactNode;
  /** Error message(s); the field is marked invalid and described by them. */
  error?: string | string[] | null;
  /** Optional element on the right of the label row (e.g. "Forgot password?"). */
  labelAction?: ReactNode;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, hint, error, labelAction, id, className, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const messages = Array.isArray(error) ? error : error ? [error] : [];
  const describedBy = [hint ? `${inputId}-hint` : null, messages.length ? `${inputId}-error` : null]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={inputId} className="text-sm font-medium text-ink">
          {label}
        </label>
        {labelAction}
      </div>
      <input
        ref={ref}
        id={inputId}
        aria-invalid={messages.length ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={cx(
          'h-11 w-full rounded-control border bg-surface px-3 text-base text-ink sm:h-10 sm:text-sm',
          'placeholder:text-ink-faint disabled:cursor-not-allowed disabled:bg-subtle',
          messages.length ? 'border-danger' : 'border-line-strong focus:border-brand-600',
        )}
        {...rest}
      />
      {hint ? (
        <p id={`${inputId}-hint`} className="text-xs text-ink-muted">
          {hint}
        </p>
      ) : null}
      {messages.length ? (
        <p id={`${inputId}-error`} className="text-xs font-medium text-danger">
          {messages.join(' ')}
        </p>
      ) : null}
    </div>
  );
});
