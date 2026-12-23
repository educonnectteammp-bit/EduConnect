import type { InboxNotification } from '@educonnect/api-client';

/** The page of the portal behind each category; general messages have none. */
const PAGE: Record<string, string> = {
  attendance: '/attendance',
  fee: '/fees',
  exam: '/results',
  form: '/forms',
  announcement: '/notices',
  account: '/account',
};

/** The page a message is about. */
export function messageTarget(n: InboxNotification): string | undefined {
  if (n.link && n.link.startsWith('/')) return n.link;
  const to = PAGE[n.category];
  if (!to) return undefined;
  if (n.student_id && ['/attendance', '/fees', '/results'].includes(to)) {
    return `${to}/${n.student_id}`;
  }
  return to;
}
