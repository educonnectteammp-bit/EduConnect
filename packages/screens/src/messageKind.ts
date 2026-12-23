import type { InboxCategory, InboxNotification } from '@educonnect/api-client';
import { STRINGS } from '@educonnect/api-client';
import {
  Award,
  BellRing,
  CalendarCheck,
  CalendarDays,
  ClipboardList,
  Megaphone,
  MessageSquare,
  UserRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

/** Icons of the spec's inbox categories. */
const INBOX_ICON: Record<InboxCategory, LucideIcon> = {
  general: MessageSquare,
  academic: ClipboardList,
  attendance: CalendarCheck,
  fees: Wallet,
  exam: Award,
  events: CalendarDays,
  account: UserRound,
  important: Megaphone,
};

const CATEGORY: Record<string, { label: string; icon: LucideIcon }> = {
  attendance: { label: 'Attendance', icon: CalendarCheck },
  fee: { label: 'Fees', icon: Wallet },
  exam: { label: 'Results', icon: Award },
  form: { label: 'Forms', icon: ClipboardList },
  announcement: { label: 'Announcements', icon: Megaphone },
  general: { label: 'Messages', icon: MessageSquare },
  account: { label: 'Account', icon: BellRing },
};

/** The icon and category name shown with a message. */
export function messageKind(n: InboxNotification) {
  const c = CATEGORY[n.category] ?? CATEGORY.general!;
  return n.inbox_category
    ? {
        icon: INBOX_ICON[n.inbox_category],
        label: STRINGS.inbox.categories[n.inbox_category],
      }
    : { icon: c.icon, label: c.label };
}
