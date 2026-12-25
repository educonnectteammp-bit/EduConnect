import { Check } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { buttonStyles, type ButtonSize, type ButtonVariant } from './buttonStyles';
import { Spinner } from './Spinner';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, keeps the label for screen readers and blocks clicks. */
  loading?: boolean;
  /** It worked: a tick for the moment until the next page is there. Blocks clicks too. */
  done?: boolean;
  leadingIcon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    done = false,
    leadingIcon,
    disabled,
    className,
    children,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading || done}
      aria-busy={(loading && !done) || undefined}
      className={buttonStyles({ variant, size, className })}
      {...rest}
    >
      {done ? (
        <Check className="size-4 animate-settle" aria-hidden />
      ) : loading ? (
        <Spinner size="sm" label={null} />
      ) : (
        leadingIcon
      )}
      {children}
    </button>
  );
});
