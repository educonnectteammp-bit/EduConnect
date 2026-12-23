import { STRINGS } from '@educonnect/api-client';
import type { AccentTone, NavItem } from '@educonnect/ui';
import {
  Activity,
  Award,
  BellRing,
  CalendarCheck,
  CalendarDays,
  ClipboardList,
  FolderOpen,
  House,
  Inbox,
  Megaphone,
  MessageSquare,
  Settings,
  Sparkles,
  UserRound,
  Wallet,
} from 'lucide-react';

export interface PortalNavItem extends NavItem {
  icon: NonNullable<NavItem['icon']>;
  /** The pastel of the icon beside this page's title. */
  tone: AccentTone;
  /** EduConnect AI is for students (S-82). */
  studentOnly?: boolean;
}

const t = STRINGS.nav;

/** The spec's menu order (S-74). */
export const portalNav: PortalNavItem[] = [
  {
    to: '/',
    label: t.home,
    icon: House,
    tone: 'accent',
    end: true,
    primary: true,
    section: 'Academics',
  },
  {
    to: '/attendance',
    label: t.attendance,
    icon: CalendarCheck,
    tone: 'success',
    primary: true,
    section: 'Academics',
  },
  {
    to: '/results',
    label: t.results,
    icon: Award,
    tone: 'brand',
    primary: true,
    section: 'Academics',
  },
  { to: '/fees', label: t.fees, icon: Wallet, tone: 'accent', primary: true, section: 'Academics' },
  { to: '/inbox', label: t.inbox, icon: Inbox, tone: 'info', primary: true, section: 'College' },
  { to: '/notices', label: t.notices, icon: Megaphone, tone: 'accent', section: 'College' },
  { to: '/events', label: t.events, icon: CalendarDays, tone: 'brand', section: 'College' },
  { to: '/forms', label: t.forms, icon: ClipboardList, tone: 'info', section: 'College' },
  { to: '/documents', label: t.documents, icon: FolderOpen, tone: 'success', section: 'College' },
  { to: '/queries', label: t.askOffice, icon: MessageSquare, tone: 'brand', section: 'College' },
  { to: '/profile', label: t.myDetails, icon: UserRound, tone: 'accent', section: 'You' },
  { to: '/ai', label: t.ai, icon: Sparkles, tone: 'brand', section: 'You', studentOnly: true },
  { to: '/account', label: t.settings, icon: Settings, tone: 'neutral', section: 'You' },
  { to: '/messages', label: t.messageSettings, icon: BellRing, tone: 'info', section: 'You' },
  { to: '/status', label: t.serviceStatus, icon: Activity, tone: 'success', section: 'You' },
];

/** The menu entry a page belongs to: `/fees/<student>` belongs to `/fees`. */
export function pageEntry(path: string): PortalNavItem | undefined {
  const root = `/${path.split('/')[1] ?? ''}`;
  return portalNav.find((item) => item.to === root);
}
