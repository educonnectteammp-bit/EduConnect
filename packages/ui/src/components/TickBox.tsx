import type { InputHTMLAttributes } from 'react';
import { cx } from '../utils/cx';

/**
 * A tick box whose name is not shown beside it (in tables; pass `aria-label`). On a touch
 * screen the area that reacts is 44 px, without making the row taller.
 */
export function TickBox({
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <label
      className={cx(
        'inline-flex items-center justify-center align-middle pointer-coarse:-m-2.5 pointer-coarse:size-11',
        className,
      )}
    >
      <input type="checkbox" {...rest} />
    </label>
  );
}
