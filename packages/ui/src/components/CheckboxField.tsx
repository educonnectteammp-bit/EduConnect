import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cx } from '../utils/cx';

export interface CheckboxFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
  hint?: ReactNode;
}

/** Checkbox with a clickable label and optional hint (described-by). */
export const CheckboxField = forwardRef<HTMLInputElement, CheckboxFieldProps>(
  function CheckboxField({ label, hint, id, className, ...rest }, ref) {
    const autoId = useId();
    const inputId = id ?? autoId;
    return (
      <div className={cx('flex items-start gap-3 pointer-coarse:min-h-11', className)}>
        <input
          ref={ref}
          id={inputId}
          type="checkbox"
          aria-describedby={hint ? `${inputId}-hint` : undefined}
          className="mt-0.5 size-5 shrink-0 rounded border-line-strong accent-brand-solid pointer-coarse:mt-2.5 pointer-coarse:size-6"
          {...rest}
        />
        <div className="min-w-0">
          <label
            htmlFor={inputId}
            className={cx(
              'text-sm font-medium text-ink pointer-coarse:block pointer-coarse:pt-3',
              hint ? 'pointer-coarse:pb-1' : 'pointer-coarse:pb-3',
            )}
          >
            {label}
          </label>
          {hint ? (
            <p id={`${inputId}-hint`} className="text-xs text-ink-muted">
              {hint}
            </p>
          ) : null}
        </div>
      </div>
    );
  },
);
