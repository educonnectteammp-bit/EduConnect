import { Fragment, type ReactNode } from 'react';

/**
 * Text that may hold an email address: the address breaks before the "@" when it must,
 * and never makes the page wider than the screen. Anything else is shown as it is.
 */
export function EmailText({ text }: { text: ReactNode }) {
  if (typeof text !== 'string' || !text.includes('@')) return text;
  return (
    <span className="wrap-anywhere">
      {text.split('@').map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? (
            <>
              <wbr />@
            </>
          ) : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
}
