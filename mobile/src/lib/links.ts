/** Pure helpers for notification payloads and portal links (unit-tested). */

/** Where a tapped push opens (S-62): the screen its link names, else its Inbox message. */
export function pushTarget(data: unknown): { route: string | null; messageId: string | null } {
  const link =
    data && typeof data === 'object' ? (data as Record<string, unknown>).link : undefined;
  return {
    route: typeof link === 'string' ? appRouteFor(link) : null,
    messageId: messageIdFrom(data),
  };
}

/** The Inbox message a push notification is about (data.recipient_id from the server). */
export function messageIdFrom(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const id = (data as Record<string, unknown>).recipient_id;
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

/** Where a portal link opens in the app; null when the app has no such screen (documents
 * and questions are on the web only, S-52, S-57). */
export function appRouteFor(link: string | null | undefined): string | null {
  if (!link) return null;
  const path = link.replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0] ?? '';
  // An event opens in the notice screen, which shows its date, place and organiser.
  const notice = path.match(/^\/(?:notices|events)\/([\w-]+)$/);
  if (notice) return `/notices/${notice[1]}`;
  // Account and security notices (link codes, guardians, sign-outs) open Settings.
  if (path === '/account' || path === '/profile') return '/settings';
  if (path === '/') return '/';
  for (const section of ['attendance', 'fees', 'results', 'forms', 'notices', 'events', 'inbox']) {
    if (path === `/${section}` || path.startsWith(`/${section}/`)) return `/${section}`;
  }
  return null;
}
