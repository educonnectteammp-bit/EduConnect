import type { ReactNode } from 'react';
import { cx } from '../utils/cx';

/**
 * A labelled file input on a dashed area: choose a file or drop one on it. The caller
 * checks the file and gives the problem back as `error`.
 */
export function FileField({
  id,
  label,
  accept,
  hint,
  error,
  disabled,
  onChange,
}: {
  id: string;
  label: ReactNode;
  accept: string;
  hint?: ReactNode;
  error?: string | null;
  disabled?: boolean;
  onChange(file: File | null): void;
}) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        type="file"
        accept={accept}
        disabled={disabled}
        className={cx(
          'w-full rounded-control border border-dashed bg-subtle/50 p-2 text-sm transition-colors hover:bg-subtle',
          error ? 'border-danger' : 'border-line-strong',
        )}
        aria-describedby={describedBy.join(' ') || undefined}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-xs break-words text-ink-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="animate-rise text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
