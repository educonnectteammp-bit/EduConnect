/** Pure helpers for notification payloads and portal links (unit-tested). */

/** The Inbox message a push notification is about (data.recipient_id from the server). */
export function messageIdFrom(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const id = (data as Record<string, unknown>).recipient_id;
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

/** Where a portal link opens in the app; null when the app has no such screen. */
export function appRouteFor(link: string | null | undefined): string | null {
  if (!link) return null;
  const path = link.replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0] ?? '';
  const notice = path.match(/^\/notices\/([\w-]+)$/);
  if (notice) return `/notices/${notice[1]}`;
  for (const section of [
    'attendance',
    'fees',
    'results',
    'forms',
    'documents',
    'notices',
    'inbox',
  ]) {
    if (path === `/${section}` || path.startsWith(`/${section}/`)) return `/${section}`;
  }
  return null;
}
