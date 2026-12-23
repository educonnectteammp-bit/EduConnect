import { Menu, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { cx } from '../utils/cx';
import { BottomNav } from './BottomNav';
import { Brand } from './Brand';
import { SidebarNav } from './SidebarNav';
import type { LayoutProps } from './types';

export interface AppShellProps extends LayoutProps {
  /**
   * How the menu is reached below the lg breakpoint: a slide-in drawer (staff, long
   * menus) or a bottom tab bar with "More" (students and parents, thumb reach).
   */
  mobileNav: 'drawer' | 'tabs';
}

const iconButton =
  'flex size-11 shrink-0 items-center justify-center rounded-control text-ink-muted transition-colors hover:bg-subtle hover:text-ink';

/** Menu drawer on <dialog>: focus stays inside, Escape closes it and focus returns. */
function Drawer({
  open,
  onClose,
  brand,
  navItems,
}: Pick<LayoutProps, 'brand' | 'navItems'> & { open: boolean; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label="Menu"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // A click on the backdrop lands on the dialog element itself.
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className="drawer m-0 h-dvh max-h-none w-80 max-w-[86vw] rounded-r-card bg-surface p-0 text-ink shadow-overlay backdrop:bg-black/45 lg:hidden"
    >
      {open ? (
        <div className="flex h-full flex-col pl-[env(safe-area-inset-left)]">
          <div className="flex h-18 shrink-0 items-center justify-between gap-2 pr-2 pl-5">
            <Brand {...brand} />
            <button type="button" aria-label="Close menu" className={iconButton} onClick={onClose}>
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <SidebarNav items={navItems} />
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

/**
 * The frame of every signed-in page, shared by the staff app and the portal: a sidebar
 * on desktop, a top bar, and the menu in a drawer or a bottom tab bar on smaller screens.
 */
export function AppShell({
  brand,
  navItems,
  headerActions,
  headerContent,
  footer,
  mobileNav,
}: AppShellProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMenuOpen(false), [location.pathname]);
  const tabs = mobileNav === 'tabs';

  return (
    <div
      className={cx(
        // The side insets keep the page clear of the notch when a phone is held sideways.
        'app-shell flex min-h-dvh flex-col pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] lg:pl-68',
        tabs &&
          'pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-0 short:pb-[calc(3rem+env(safe-area-inset-bottom))]',
      )}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-surface focus:px-4 focus:py-3 focus:shadow-overlay"
      >
        Skip to content
      </a>

      <aside className="fixed inset-y-0 left-0 z-20 hidden w-68 flex-col border-r border-line/70 bg-surface lg:flex">
        <div className="flex h-18 shrink-0 items-center px-5">
          <Link to="/" aria-label={`${brand.name} home`} className="min-w-0 rounded-control">
            <Brand {...brand} />
          </Link>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <SidebarNav items={navItems} />
        </div>
      </aside>

      {tabs ? null : (
        <Drawer
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          brand={brand}
          navItems={navItems}
        />
      )}

      <header className="sticky top-0 z-30 mr-[calc(-1*env(safe-area-inset-right))] ml-[calc(-1*env(safe-area-inset-left))] border-b border-line/60 bg-canvas/90 pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] backdrop-blur-md lg:ml-0 lg:pl-0 short:static">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-2 px-3 max-[22rem]:gap-1 sm:gap-3 sm:px-6 lg:h-18 lg:px-8">
          {tabs ? null : (
            <button
              type="button"
              aria-label="Open menu"
              aria-expanded={menuOpen}
              className={cx(iconButton, 'lg:hidden')}
              onClick={() => setMenuOpen(true)}
            >
              <Menu className="size-5" aria-hidden />
            </button>
          )}
          {/* With a search box in the bar, the brand gives way to it on phones. */}
          <Link
            to="/"
            aria-label={`${brand.name} home`}
            className={cx(
              'min-w-0 rounded-control lg:hidden',
              headerContent ? 'hidden shrink-0 sm:block' : undefined,
            )}
          >
            <Brand name={brand.name} caption={tabs ? brand.caption : undefined} />
          </Link>
          <div className="flex min-w-0 flex-1 items-center">{headerContent}</div>
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-2">{headerActions}</div>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <Outlet />
      </main>

      {footer ? (
        <footer className="mx-auto w-full max-w-7xl px-4 pb-6 text-xs text-ink-faint sm:px-6 lg:px-8">
          {footer}
        </footer>
      ) : null}

      {tabs ? <BottomNav items={navItems} /> : null}
    </div>
  );
}
