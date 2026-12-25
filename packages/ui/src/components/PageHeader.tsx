import type { ReactNode } from 'react';
import { cx } from '../utils/cx';
import { EmailText } from './EmailText';

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** An icon tile or avatar before the title. */
  leading?: ReactNode;
  /** `hero` puts the header on a soft peach-to-lavender card (home and profile pages). */
  variant?: 'plain' | 'hero';
}

export function PageHeader({
  title,
  description,
  actions,
  leading,
  variant = 'plain',
}: PageHeaderProps) {
  const hero = variant === 'hero';
  return (
    <div
      className={cx(
        'mb-6 flex flex-wrap items-center justify-between gap-4 lg:mb-8',
        hero &&
          'rounded-card border border-line/70 bg-linear-120 from-accent-soft via-surface to-brand-50 p-5 shadow-card sm:p-6 fresh:animate-arrive',
      )}
    >
      {/* The basis keeps a long description from pushing the actions onto their own line. */}
      <div
        className={cx(
          'flex min-w-0 flex-1 basis-72 gap-4',
          hero || !description ? 'items-center' : 'items-start',
          // On the narrowest phones the picture goes above, so a long surname stays whole.
          hero && 'max-[24rem]:flex-col max-[24rem]:items-start max-[24rem]:gap-3',
        )}
      >
        {leading}
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-balance wrap-anywhere text-ink sm:text-[1.75rem] lg:text-[2rem] lg:leading-tight">
            {title}
          </h1>
          {description ? (
            <p className="mt-1.5 max-w-prose text-sm text-ink-muted sm:text-[0.9375rem]">
              <EmailText text={description} />
            </p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
