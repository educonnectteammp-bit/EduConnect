import { Menu, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { cx } from '../utils/cx';
import { NavCount } from './NavCount';
import type { NavItem } from './types';

const tab =
  'flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px] tracking-tight max-[359px]:flex-auto max-[359px]:tracking-tighter sm:text-xs sm:tracking-normal short:h-12 short:flex-row short:gap-1.5';

function TabIcon({
  icon: Icon,
  active,
  badge,
}: {
  icon?: NavItem['icon'];
  active: boolean;
  badge?: number;
}) {
  return (
    <span
      className={cx(
        'relative flex h-7 w-12 items-center justify-center rounded-full transition-colors short:w-9',
        active && 'bg-brand-50',
      )}
    >
      {Icon ? <Icon className="size-5" aria-hidden /> : null}
      <NavCount value={badge} className="absolute -top-1 left-7 short:left-5" />
    </span>
  );
}

/**
 * "More": a disclosure with the remaining destinations. Closed by Escape, a tap outside,
 * or choosing an item; focus returns to the button.
 */
function MoreMenu({ items }: { items: NavItem[] }) {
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

  const on = active || open;
  return (
    <div ref={root} className="flex min-w-0 flex-1 max-[359px]:flex-auto">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className={cx(tab, on ? 'font-semibold text-brand-800' : 'font-medium text-ink-muted')}
      >
        <TabIcon icon={open ? X : Menu} active={on} badge={badge} />
        More
      </button>
      {open ? (
        <div
          id={panelId}
          className="fixed right-[calc(0.75rem+env(safe-area-inset-right))] bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-3 z-40 max-h-[calc(100dvh-10rem)] animate-rise overflow-y-auto rounded-card border border-line/70 bg-surface p-3 shadow-overlay sm:left-auto sm:w-96 short:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] short:max-h-[calc(100dvh-4.5rem)]"
        >
          <ul className="grid grid-cols-2 gap-1">
            {items.map(({ to, label, icon: Icon, end, badge: count }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cx(
                      'flex min-h-12 items-center gap-3 rounded-control px-3 py-2 text-sm',
                      isActive
                        ? 'bg-brand-50 font-semibold text-brand-800'
                        : 'font-medium text-ink hover:bg-subtle',
                    )
                  }
                >
                  {Icon ? <Icon className="size-5 shrink-0 text-brand-700" aria-hidden /> : null}
                  <span className="min-w-0 flex-1">{label}</span>
                  <NavCount value={count} />
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Tab bar at the bottom of phones and tablets: the primary items, then "More". */
export function BottomNav({ items }: { items: NavItem[] }) {
  const grouped = items.some((i) => i.primary);
  const primary = grouped ? items.filter((i) => i.primary) : items;
  const more = grouped ? items.filter((i) => !i.primary) : [];
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line/70 bg-surface pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] lg:hidden"
    >
      {primary.map(({ to, label, icon, end, badge }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            cx(tab, isActive ? 'font-semibold text-brand-800' : 'font-medium text-ink-muted')
          }
        >
          {({ isActive }) => (
            <>
              <TabIcon icon={icon} active={isActive} badge={badge} />
              <span className="max-w-full truncate">{label}</span>
            </>
          )}
        </NavLink>
      ))}
      {more.length ? <MoreMenu items={more} /> : null}
    </nav>
  );
}
