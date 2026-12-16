import { STRINGS } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { UserMenu } from '@educonnect/screens';
import { ToastProvider, TopNavLayout, type NavItem } from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Award,
  Bell as BellIcon,
  BellRing,
  CalendarCheck,
  CalendarDays,
  ClipboardList,
  FolderOpen,
  Home,
  Inbox,
  Megaphone,
  MessageSquare,
  Settings,
  Sparkles,
  UserRound,
  Wallet,
} from 'lucide-react';
import { isLimitedPath } from '@educonnect/screens';
import { Link } from 'react-router';
import { api, brand } from './lib/api';
import { inboxKey } from './lib/portal';

/** The spec's menu order (S-74). EduConnect AI is for students (S-82). */
function navItems(unread: number, student: boolean): NavItem[] {
  const t = STRINGS.nav;
  const items: (NavItem | null)[] = [
    { to: '/', label: t.home, icon: Home, end: true, primary: true },
    { to: '/attendance', label: t.attendance, icon: CalendarCheck, primary: true },
    { to: '/results', label: t.results, icon: Award, primary: true },
    { to: '/fees', label: t.fees, icon: Wallet, primary: true },
    { to: '/inbox', label: t.inbox, icon: Inbox, primary: true, badge: unread },
    { to: '/notices', label: t.notices, icon: Megaphone },
    { to: '/events', label: t.events, icon: CalendarDays },
    { to: '/forms', label: t.forms, icon: ClipboardList },
    { to: '/documents', label: t.documents, icon: FolderOpen },
    { to: '/queries', label: t.askOffice, icon: MessageSquare },
    { to: '/profile', label: t.myDetails, icon: UserRound },
    student ? { to: '/ai', label: t.ai, icon: Sparkles } : null,
    { to: '/account', label: t.settings, icon: Settings },
    { to: '/messages', label: t.messageSettings, icon: BellRing },
    { to: '/status', label: t.serviceStatus, icon: Activity },
  ];
  return items.filter((item): item is NavItem => item !== null);
}

/** The bell in the header (S-15): opens the Inbox and shows the unread count. */
function Bell({ unread }: { unread: number }) {
  return (
    <Link
      to="/inbox"
      aria-label={STRINGS.nav.notifications(unread)}
      className="relative inline-flex size-9 items-center justify-center rounded-full text-ink-muted hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-600"
    >
      <BellIcon className="size-5" aria-hidden />
      {unread ? (
        <span className="absolute -top-0.5 -right-0.5 min-w-5 rounded-full bg-danger-solid px-1 text-center text-[11px] leading-5 font-semibold text-white">
          {unread > 99 ? '99+' : unread}
        </span>
      ) : null}
    </Link>
  );
}

export function PortalLayout() {
  const { user } = useAuth();
  // Unread count for the Inbox badge; refreshed every minute while the portal is open.
  const unread = useQuery({
    queryKey: [...inboxKey, 'unread-count'],
    queryFn: ({ signal }) => api.notifications.list({ page_size: 1 }, signal),
    enabled: Boolean(user),
    refetchInterval: 60_000,
    select: (page) => page.unread,
  });
  return (
    <ToastProvider>
      <TopNavLayout
        brand={brand}
        navItems={navItems(unread.data ?? 0, user?.role === 'STUDENT').filter(
          (item) => !user?.limited || isLimitedPath(item.to),
        )}
        headerActions={
          <div className="flex items-center gap-1">
            {user?.limited ? null : <Bell unread={unread.data ?? 0} />}
            <UserMenu />
          </div>
        }
        footer="EduConnect · Smart College Management and Parent Notification System"
      />
    </ToastProvider>
  );
}
