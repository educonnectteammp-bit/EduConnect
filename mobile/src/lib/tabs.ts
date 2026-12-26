/** Which section of the bottom bar a page belongs to (unit-tested). */
export type TabName = 'home' | 'attendance' | 'results' | 'fees' | 'inbox' | 'more';

const SECTIONS: [path: string, tab: TabName][] = [
  ['/attendance', 'attendance'],
  ['/results', 'results'],
  ['/result', 'results'],
  ['/fees', 'fees'],
  ['/receipt', 'fees'],
  ['/inbox', 'inbox'],
];

/** Pages opened from "More" (notices, settings and so on) light up "More". */
export function tabOf(pathname: string): TabName {
  if (pathname === '/') return 'home';
  const found = SECTIONS.find(([path]) => pathname === path || pathname.startsWith(`${path}/`));
  return found ? found[1] : 'more';
}
