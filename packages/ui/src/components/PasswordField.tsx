import { forwardRef, useState } from 'react';
import { passwordStrength } from './passwordStrength';
import { TextField, type TextFieldProps } from './TextField';

const STRENGTH = {
  weak: { label: 'Weak', bars: 1, color: 'bg-danger-solid' },
  fair: { label: 'Okay', bars: 2, color: 'bg-warning-solid' },
  strong: { label: 'Strong', bars: 3, color: 'bg-success-solid' },
} as const;

export interface PasswordFieldProps extends Omit<TextFieldProps, 'type'> {
  /** Show a weak / okay / strong meter under the field (for new passwords). */
  showStrength?: boolean;
}

/** Password input with a Show / Hide button and an optional strength meter. */
export const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(
  function PasswordField({ showStrength, labelAction, value, hint, ...rest }, ref) {
    const [visible, setVisible] = useState(false);
    const strength = showStrength ? passwordStrength(String(value ?? '')) : null;
    const meter = strength ? STRENGTH[strength] : null;
    return (
      <div className="flex flex-col gap-1.5">
        <TextField
          ref={ref}
          type={visible ? 'text' : 'password'}
          value={value}
          labelAction={
            <span className="flex items-baseline gap-3 max-[22rem]:gap-2">
              {labelAction}
              <button
                type="button"
                className="-my-1.5 rounded-sm py-1.5 text-sm font-medium text-brand-700 hover:underline max-[22rem]:text-xs pointer-coarse:-mt-3.5 pointer-coarse:min-w-11 pointer-coarse:pt-3.5 pointer-coarse:text-right"
                aria-pressed={visible}
                onClick={() => setVisible((v) => !v)}
              >
                {visible ? 'Hide' : 'Show'}
              </button>
            </span>
          }
          hint={hint}
          {...rest}
        />
        {meter ? (
          <div className="flex items-center gap-2" aria-live="polite">
            <div className="flex flex-1 gap-1" aria-hidden="true">
              {[1, 2, 3].map((bar) => (
                <span
                  key={bar}
                  className={`h-1.5 flex-1 rounded-full transition-colors ${bar <= meter.bars ? meter.color : 'bg-line'}`}
                />
              ))}
            </div>
            <span className="text-xs text-ink-muted">Password strength: {meter.label}</span>
          </div>
        ) : null}
      </div>
    );
  },
);
