import { Award, CalendarCheck, Megaphone, Wallet } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { cx } from '../utils/cx';
import { usePageTitle } from '../utils/usePageTitle';
import { Brand } from './Brand';
import type { BrandProps } from './types';

export interface AuthShellProps {
  brand: BrandProps;
  /** A new title means a new screen: the content below it starts afresh and arrives again. */
  title: string;
  description?: ReactNode;
  /** The content brings its own parts in, with `arrive` from `[--n:2]` on. */
  parts?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}

const TILES = [
  { icon: CalendarCheck, tint: 'bg-success-soft text-success' },
  { icon: Award, tint: 'bg-brand-50 text-brand-700' },
  { icon: Wallet, tint: 'bg-accent-soft text-accent-ink' },
  { icon: Megaphone, tint: 'bg-info-soft text-info' },
];

/** The logo and the decorative panel arrive once; after that only the card's content changes. */
let arrived = false;

/**
 * Sign-in, sign-up and password screens: one card on a soft gradient, with a decorative
 * panel beside it on wide screens.
 */
export function AuthShell({ brand, title, description, parts, children, footer }: AuthShellProps) {
  const [first] = useState(!arrived);
  useEffect(() => {
    arrived = true;
  }, []);
  usePageTitle(title, brand.name);
  return (
    <div
      className={cx(
        'grid min-h-dvh bg-linear-to-br from-canvas via-canvas to-brand-50 lg:grid-cols-[1fr_1.1fr]',
        // Coming from another sign-in screen: let its card fade first.
        !first && '[--after:1]',
      )}
    >
      <div
        aria-hidden
        className="relative hidden flex-col justify-center overflow-hidden bg-linear-to-br from-accent-soft via-canvas to-brand-50 p-12 lg:flex xl:p-20"
      >
        <span className="absolute -top-24 -left-20 size-80 rounded-full bg-accent-base/15 blur-3xl" />
        <span className="absolute -right-16 -bottom-24 size-96 rounded-full bg-brand-400/20 blur-3xl" />
        <div className="relative mx-auto grid w-full max-w-sm grid-cols-2 gap-5">
          {TILES.map(({ icon: Icon, tint }, index) => (
            <span
              key={tint}
              style={{ '--n': index } as CSSProperties}
              className={cx(
                'flex aspect-square flex-col justify-between rounded-[1.75rem] bg-surface p-6 shadow-raised',
                index % 2 ? 'translate-y-8' : undefined,
                first && 'arrive',
              )}
            >
              <span className={cx('flex size-14 items-center justify-center rounded-tile', tint)}>
                <Icon className="size-7" />
              </span>
              <span className="space-y-2">
                <span className="block h-2 w-4/5 rounded-full bg-line/80" />
                <span className="block h-2 w-1/2 rounded-full bg-line/50" />
              </span>
            </span>
          ))}
        </div>
      </div>

      <main
        id="main"
        className="flex min-w-0 flex-col items-center justify-center px-[max(1rem,env(safe-area-inset-left),env(safe-area-inset-right))] py-8 sm:px-[max(2rem,env(safe-area-inset-left),env(safe-area-inset-right))] sm:py-12"
      >
        <div className="w-full max-w-md">
          <div
            className={cx(
              'mb-7 flex justify-center [view-transition-name:auth-brand]',
              first && 'arrive',
            )}
          >
            <Brand {...brand} />
          </div>
          <div
            data-card
            className={cx(
              'rounded-3xl border border-line/60 bg-surface p-6 shadow-raised [view-transition-name:auth-card] sm:p-8',
              first && 'arrive',
            )}
          >
            <div key={`${title}-heading`} className="arrive [--n:1]">
              <h1 className="text-2xl font-semibold tracking-tight text-balance text-ink sm:text-[1.75rem]">
                {title}
              </h1>
              {description ? <p className="mt-2 text-sm text-ink-muted">{description}</p> : null}
            </div>
            <div key={title} className={cx('mt-6', !parts && 'arrive [--n:2]')}>
              {children}
            </div>
          </div>
          {footer ? (
            <div
              key={`${title}-footer`}
              className="mt-6 arrive text-center text-sm text-ink-muted [--n:3]"
            >
              {footer}
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
