import { Menu, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { cx } from '../utils/cx';
import { Brand } from './Brand';
import type { LayoutProps, NavItem } from './types';

function Count({ value, className }: { value?: number; className?: string }) {
  if (!value) return null;
  return (
    <span
      className={cx(
        'inline-flex min-w-5 items-center justify-center rounded-full bg-danger-solid px-1.5 text-[11px] leading-5 font-semibold text-white',
        className,
      )}
    >
      {value > 99 ? '99+' : value}
      <span className="sr-only"> new</span>
    </span>
  );
}

/**
 * "More" menu: a disclosure with the secondary destinations. Closed by Escape, a click
 * outside, or choosing an item; focus returns to the button.
 */
function MoreMenu({ items, placement }: { items: NavItem[]; placement: 'header' | 'bottom' }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const active = items.some((i) =>
    i.end ? location.pathname === i.to : location.pathname.startsWith(i.to),
  );
  const badge = items.reduce((sum, i) => sum + (i.badge ?? 0), 0);

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const Icon = open ? X : Menu;
  return (
    <div ref={root} className={cx('relative', placement === 'bottom' && 'flex flex-1')}>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className={cx(
          placement === 'header'
            ? 'flex h-10 items-center gap-2 rounded-control px-3 text-sm font-medium transition-colors'
            : 'flex h-16 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium tracking-tight sm:text-xs',
          placement === 'header' &&
            (active || open
              ? 'bg-brand-50 text-brand-800'
              : 'text-ink-muted hover:bg-subtle hover:text-ink'),
          placement === 'bottom' && (active || open ? 'text-brand-700' : 'text-ink-muted'),
        )}
      >
        <span className="relative">
          <Icon className={placement === 'header' ? 'size-4' : 'size-5'} aria-hidden />
          {placement === 'bottom' ? (
            <Count value={badge} className="absolute -top-2 left-3" />
          ) : null}
        </span>
        More
        {placement === 'header' ? <Count value={badge} /> : null}
      </button>
      {open ? (
        <div
          id={panelId}
          className={cx(
            'z-40 w-64 rounded-card border border-line bg-surface py-1 shadow-overlay',
            placement === 'header' ? 'absolute right-0 mt-2' : 'fixed right-2 bottom-18',
          )}
        >
          <ul>
            {items.map(({ to, label, icon: ItemIcon, end, badge: count }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cx(
                      'flex h-11 items-center gap-3 px-4 text-sm',
                      isActive
                        ? 'bg-brand-50 font-medium text-brand-800'
                        : 'text-ink hover:bg-subtle',
                    )
                  }
                >
                  {ItemIcon ? <ItemIcon className="size-4 text-ink-muted" aria-hidden /> : null}
                  <span className="flex-1">{label}</span>
                  <Count value={count} />
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Simple layout for parents and students: top bar on desktop, bottom tab bar on
 * phones (thumb reach), single readable content column. When some items are marked
 * primary, both bars show those and put the rest in a "More" menu.
 */
export function TopNavLayout({ brand, navItems, headerActions, footer }: LayoutProps) {
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cx(
      'flex h-10 items-center gap-2 rounded-control px-3 text-sm font-medium whitespace-nowrap transition-colors',
      isActive ? 'bg-brand-50 text-brand-800' : 'text-ink-muted hover:bg-subtle hover:text-ink',
    );
  const grouped = navItems.some((i) => i.primary);
  const primary = grouped ? navItems.filter((i) => i.primary) : navItems;
  const more = grouped ? navItems.filter((i) => !i.primary) : [];

  return (
    <div className="flex min-h-dvh flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center gap-4 px-4 sm:px-6">
          <Link to="/" aria-label={`${brand.name} home`}>
            <Brand {...brand} />
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
            {primary.map(({ to, label, end, badge }) => (
              <NavLink key={to} to={to} end={end} className={linkClass}>
                {label}
                <Count value={badge} />
              </NavLink>
            ))}
            {more.length ? <MoreMenu items={more} placement="header" /> : null}
          </nav>
          <div className="ml-auto flex items-center gap-2">{headerActions}</div>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>

      {footer ? (
        <footer className="mx-auto w-full max-w-5xl px-4 pb-6 text-xs text-ink-faint sm:px-6">
          {footer}
        </footer>
      ) : null}

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {primary.map(({ to, label, icon: Icon, end, badge }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cx(
                'flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium tracking-tight sm:text-xs',
                isActive ? 'text-brand-700' : 'text-ink-muted',
              )
            }
          >
            <span className="relative">
              {Icon ? <Icon className="size-5" aria-hidden /> : null}
              <Count value={badge} className="absolute -top-2 left-3" />
            </span>
            <span className="max-w-full truncate px-1">{label}</span>
          </NavLink>
        ))}
        {more.length ? <MoreMenu items={more} placement="bottom" /> : null}
      </nav>
    </div>
  );
}
