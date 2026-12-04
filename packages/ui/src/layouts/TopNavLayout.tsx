import { Link, NavLink, Outlet } from 'react-router';
import { cx } from '../utils/cx';
import { Brand } from './Brand';
import type { LayoutProps } from './types';

/**
 * Simple layout for parents and students: top bar on desktop, bottom tab bar on
 * phones (thumb reach), single readable content column.
 */
export function TopNavLayout({ brand, navItems, headerActions, footer }: LayoutProps) {
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cx(
      'flex h-10 items-center gap-2 rounded-control px-3 text-sm font-medium transition-colors',
      isActive ? 'bg-brand-50 text-brand-800' : 'text-ink-muted hover:bg-subtle hover:text-ink',
    );

  return (
    <div className="flex min-h-dvh flex-col pb-16 sm:pb-0">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 w-full max-w-4xl items-center gap-6 px-4 sm:px-6">
          <Link to="/" aria-label={`${brand.name} home`}>
            <Brand {...brand} />
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-1 sm:flex">
            {navItems.map(({ to, label, end }) => (
              <NavLink key={to} to={to} end={end} className={linkClass}>
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">{headerActions}</div>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>

      {footer ? (
        <footer className="mx-auto w-full max-w-4xl px-4 pb-6 text-xs text-ink-faint sm:px-6">
          {footer}
        </footer>
      ) : null}

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface sm:hidden"
      >
        {navItems.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cx(
                'flex h-16 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium',
                isActive ? 'text-brand-700' : 'text-ink-muted',
              )
            }
          >
            {Icon ? <Icon className="size-5" aria-hidden /> : null}
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
