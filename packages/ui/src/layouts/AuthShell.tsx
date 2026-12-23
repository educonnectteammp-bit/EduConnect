import { Award, CalendarCheck, Megaphone, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../utils/cx';
import { Brand } from './Brand';
import type { BrandProps } from './types';

export interface AuthShellProps {
  brand: BrandProps;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

const TILES = [
  { icon: CalendarCheck, tint: 'bg-success-soft text-success' },
  { icon: Award, tint: 'bg-brand-50 text-brand-700' },
  { icon: Wallet, tint: 'bg-accent-soft text-accent-ink' },
  { icon: Megaphone, tint: 'bg-info-soft text-info' },
];

/**
 * Sign-in, sign-up and password screens: one card on a soft gradient, with a decorative
 * panel beside it on wide screens.
 */
export function AuthShell({ brand, title, description, children, footer }: AuthShellProps) {
  return (
    <div className="grid min-h-dvh bg-linear-to-br from-canvas via-canvas to-brand-50 lg:grid-cols-[1fr_1.1fr]">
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
              className={cx(
                'flex aspect-square flex-col justify-between rounded-[1.75rem] bg-surface p-6 shadow-raised',
                index % 2 ? 'translate-y-8' : undefined,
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
          <div className="mb-7 flex justify-center">
            <Brand {...brand} />
          </div>
          <div
            data-card
            className="rounded-3xl border border-line/60 bg-surface p-6 shadow-raised sm:p-8"
          >
            <h1 className="text-2xl font-semibold tracking-tight text-balance text-ink sm:text-[1.75rem]">
              {title}
            </h1>
            {description ? <p className="mt-2 text-sm text-ink-muted">{description}</p> : null}
            <div className="mt-6">{children}</div>
          </div>
          {footer ? <div className="mt-6 text-center text-sm text-ink-muted">{footer}</div> : null}
        </div>
      </main>
    </div>
  );
}
