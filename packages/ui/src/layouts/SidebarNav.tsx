import { ChevronDown } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { cx } from '../utils/cx';
import { restOf, usePresence } from '../utils/presence';
import { NavCount } from './NavCount';
import { matches } from './navMatch';
import type { NavItem } from './types';

/** Longer menus fold their groups, so the sidebar stays short enough to scan. */
const FOLD_FROM = 20;

function NavRow({ item }: { item: NavItem }) {
  const { to, label, icon: Icon, end, badge } = item;
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cx(
          'flex min-h-10 items-center gap-3 rounded-control px-3 py-2 text-sm transition-colors pointer-coarse:min-h-11',
          isActive
            ? 'bg-brand-50 font-semibold text-brand-800'
            : 'font-medium text-ink-muted hover:bg-subtle hover:text-ink',
        )
      }
    >
      {Icon ? <Icon className="size-[1.125rem] shrink-0" aria-hidden /> : null}
      <span className="min-w-0 flex-1">{label}</span>
      <NavCount value={badge} />
    </NavLink>
  );
}

function NavGroup({
  title,
  items,
  foldable,
  first,
}: {
  title?: string;
  items: NavItem[];
  foldable: boolean;
  first: boolean;
}) {
  const { pathname } = useLocation();
  const active = items.some((item) => matches(item, pathname));
  // null: not touched yet, so the group follows the page that is open.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const id = useId();
  const open = !foldable || (chosen ?? (first || active));
  const list = useRef<HTMLDivElement>(null);
  const { shown, run, gone } = usePresence(open);
  useLayoutEffect(() => {
    if (open) return;
    const rest = restOf(list.current);
    if (rest) void rest.then(gone);
    else gone();
  }, [open, gone]);
  const waiting = items.reduce((sum, item) => sum + (item.badge ?? 0), 0);

  return (
    <div className="mt-3 first:mt-0">
      {title && foldable ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setChosen(!open)}
          className={cx(
            'flex min-h-9 w-full items-center gap-2 rounded-control px-3 text-left text-xs font-semibold transition-colors hover:bg-subtle hover:text-ink pointer-coarse:min-h-11',
            active ? 'text-brand-800' : 'text-ink-faint',
          )}
        >
          <span className="flex-1">{title}</span>
          {open ? null : <NavCount value={waiting} />}
          <ChevronDown
            className={cx('size-4 transition-transform', open ? 'rotate-180' : undefined)}
            aria-hidden
          />
        </button>
      ) : title ? (
        <p className="px-3 pt-1 pb-1.5 text-xs font-semibold text-ink-faint">{title}</p>
      ) : null}
      <div
        ref={list}
        id={id}
        hidden={!shown}
        inert={!open}
        className={cx(
          'fold',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
          // Groups that are open from the start are simply there.
          run > 0 && 'starting:grid-rows-[0fr]',
        )}
      >
        {/* The margin leaves room for the focus ring, which would be cut off otherwise. */}
        <div className="-m-1 min-h-0 space-y-0.5 overflow-hidden p-1">
          {shown ? items.map((item) => <NavRow key={item.to} item={item} />) : null}
        </div>
      </div>
    </div>
  );
}

/** The main menu: items grouped by section, with the open page highlighted. */
export function SidebarNav({ items }: { items: NavItem[] }) {
  const groups: { title?: string; items: NavItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.title === item.section) last.items.push(item);
    else groups.push({ title: item.section, items: [item] });
  }
  return (
    <nav aria-label="Main" className="px-3 py-4">
      {groups.map((group, index) => (
        <NavGroup
          key={group.title ?? index}
          title={group.title}
          items={group.items}
          foldable={items.length >= FOLD_FROM}
          first={index === 0}
        />
      ))}
    </nav>
  );
}
