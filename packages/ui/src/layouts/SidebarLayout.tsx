import { Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { cx } from '../utils/cx';
import { Brand } from './Brand';
import type { LayoutProps, NavItem } from './types';

function SidebarNav({ items }: { items: NavItem[] }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5 p-3">
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            cx(
              'flex h-10 items-center gap-3 rounded-control px-3 text-sm font-medium transition-colors',
              isActive
                ? 'bg-brand-50 text-brand-800'
                : 'text-ink-muted hover:bg-subtle hover:text-ink',
            )
          }
        >
          {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

/**
 * Dense workspace layout for staff: fixed sidebar on desktop, a top bar with a
 * slide-in menu below the lg breakpoint. Renders the matched child route.
 */
export function SidebarLayout({ brand, navItems, headerActions, footer }: LayoutProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();

  useEffect(() => setMenuOpen(false), [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="min-h-dvh lg:pl-64">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>

      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-line bg-surface lg:flex">
        <div className="flex h-16 items-center border-b border-line px-5">
          <Link to="/" aria-label={`${brand.name} home`}>
            <Brand {...brand} />
          </Link>
        </div>
        <div className="flex-1 overflow-y-auto">
          <SidebarNav items={navItems} />
        </div>
        {footer ? <div className="border-t border-line p-4 text-xs text-ink-faint">{footer}</div> : null}
      </aside>

      {menuOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-ink/30"
            onClick={() => setMenuOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-surface shadow-overlay">
            <div className="flex h-16 items-center justify-between border-b border-line px-4">
              <Brand {...brand} />
              <button
                type="button"
                aria-label="Close menu"
                className="flex size-10 items-center justify-center rounded-control text-ink-muted hover:bg-subtle"
                onClick={() => setMenuOpen(false)}
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <SidebarNav items={navItems} />
          </div>
        </div>
      ) : null}

      <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface/95 px-4 backdrop-blur-sm sm:px-6">
        <button
          type="button"
          aria-label="Open menu"
          aria-expanded={menuOpen}
          className="flex size-10 items-center justify-center rounded-control text-ink-muted hover:bg-subtle lg:hidden"
          onClick={() => setMenuOpen(true)}
        >
          <Menu className="size-5" aria-hidden />
        </button>
        <div className="lg:hidden">
          <Brand name={brand.name} />
        </div>
        <div className="ml-auto flex items-center gap-2">{headerActions}</div>
      </header>

      <main id="main" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
        <Outlet />
      </main>
    </div>
  );
}
