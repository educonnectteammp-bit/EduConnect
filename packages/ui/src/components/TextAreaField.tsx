import { forwardRef, useId, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cx } from '../utils/cx';

export interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | string[] | null;
}

export const TextAreaField = forwardRef<HTMLTextAreaElement, TextAreaFieldProps>(
  function TextAreaField({ label, hint, error, id, className, rows = 3, ...rest }, ref) {
    const autoId = useId();
    const inputId = id ?? autoId;
    const messages = Array.isArray(error) ? error : error ? [error] : [];
    const describedBy = [
      hint ? `${inputId}-hint` : null,
      messages.length ? `${inputId}-error` : null,
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <div className={cx('flex flex-col gap-1.5', className)}>
        <label htmlFor={inputId} className="text-sm font-medium text-ink">
          {label}
        </label>
        <textarea
          ref={ref}
          id={inputId}
          rows={rows}
          aria-invalid={messages.length ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={cx(
            'w-full rounded-control border bg-surface px-3 py-2 text-base text-ink sm:text-sm',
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
  },
);
