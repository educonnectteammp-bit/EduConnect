import { useEffect, useId, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { cx } from '../utils/cx';

export interface CodeInputProps {
  /** The digits typed so far (up to `length`). */
  value: string;
  onChange: (value: string) => void;
  length?: number;
  label?: string;
  error?: string | null;
  disabled?: boolean;
  autoFocus?: boolean;
}

/** One box per digit; typing moves on, Backspace moves back, pasting fills every box. */
export function CodeInput({
  value,
  onChange,
  length = 6,
  label = 'Code',
  error,
  disabled,
  autoFocus,
}: CodeInputProps) {
  const id = useId();
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');

  // When the boxes are emptied (a wrong code), start again from the first box.
  useEffect(() => {
    if (value === '' && boxes.current.some((box) => box && box === document.activeElement)) {
      boxes.current[0]?.focus();
    }
  }, [value]);

  function focus(index: number) {
    boxes.current[Math.max(0, Math.min(length - 1, index))]?.focus();
  }

  function setAt(index: number, digit: string) {
    const next = digits.slice();
    next[index] = digit;
    onChange(next.join('').slice(0, length));
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!pasted) return;
    event.preventDefault();
    onChange(pasted);
    focus(pasted.length);
  }

  function onKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Backspace' && !digits[index]) {
      event.preventDefault();
      setAt(index - 1, '');
      focus(index - 1);
    } else if (event.key === 'ArrowLeft') {
      focus(index - 1);
    } else if (event.key === 'ArrowRight') {
      focus(index + 1);
    }
  }

  return (
    <fieldset
      className="flex flex-col gap-1.5"
      aria-describedby={error ? `${id}-error` : undefined}
    >
      <legend className="mb-1.5 text-sm font-medium text-ink">{label}</legend>
      <div className="flex justify-between gap-2">
        {digits.map((digit, index) => (
          <input
            key={index}
            ref={(el) => {
              boxes.current[index] = el;
            }}
            aria-label={`Digit ${index + 1} of ${length}`}
            inputMode="numeric"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            disabled={disabled}
            autoFocus={autoFocus && index === 0}
            value={digit}
            onPaste={onPaste}
            onKeyDown={(event) => onKeyDown(index, event)}
            onChange={(event) => {
              let typed = event.target.value.replace(/\D/g, '');
              // Typing over a filled box keeps only the new digit.
              if (typed.length === 2 && digit && typed.includes(digit)) {
                typed = typed.startsWith(digit) ? typed.slice(1) : typed.slice(0, 1);
              }
              // A whole code at once (autofill or fast typing) spreads over the boxes; no
              // maxLength, because the browser would cut it to one digit first.
              if (typed.length > 1) {
                onChange((digits.slice(0, index).join('') + typed).slice(0, length));
                focus(index + typed.length);
                return;
              }
              setAt(index, typed);
              if (typed) focus(index + 1);
            }}
            className={cx(
              'h-12 w-full min-w-0 rounded-control border bg-surface text-center text-lg font-semibold text-ink',
              error ? 'border-danger' : 'border-line-strong focus:border-brand-600',
            )}
          />
        ))}
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
