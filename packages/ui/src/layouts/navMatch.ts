import type { NavItem } from './types';

/** Whether a menu item leads to this address or to the part of the app it belongs to. */
export function matches(item: NavItem, path: string) {
  return item.end ? path === item.to : path === item.to || path.startsWith(`${item.to}/`);
}

/** The menu item an address belongs to; the closest one, when several do. */
export function openItem(items: NavItem[], path: string) {
  return items
    .filter((item) => matches(item, path))
    .sort((a, b) => b.to.length - a.to.length)
    .at(0);
}
