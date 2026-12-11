import { useAuth } from '@educonnect/api-client/react';
import { UserMenu } from '@educonnect/screens';
import { ToastProvider, TopNavLayout, type NavItem } from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Award,
  BellRing,
  CalendarCheck,
  ClipboardList,
  FolderOpen,
  Home,
  Inbox,
  Megaphone,
  MessageSquare,
  Settings,
  UserRound,
  Wallet,
} from 'lucide-react';
import { api, brand } from './lib/api';
import { inboxKey } from './lib/portal';

/** Only routes that exist are listed: no links to unbuilt screens. */
function navItems(unread: number): NavItem[] {
  return [
    { to: '/', label: 'Home', icon: Home, end: true, primary: true },
    { to: '/attendance', label: 'Attendance', icon: CalendarCheck, primary: true },
    { to: '/results', label: 'Results', icon: Award, primary: true },
    { to: '/fees', label: 'Fees', icon: Wallet, primary: true },
    { to: '/inbox', label: 'Inbox', icon: Inbox, primary: true, badge: unread },
    { to: '/forms', label: 'Forms', icon: ClipboardList },
    { to: '/notices', label: 'Notices and events', icon: Megaphone },
    { to: '/documents', label: 'Documents', icon: FolderOpen },
    { to: '/queries', label: 'Questions', icon: MessageSquare },
    { to: '/profile', label: 'My details', icon: UserRound },
    { to: '/messages', label: 'Message settings', icon: BellRing },
    { to: '/account', label: 'Account and security', icon: Settings },
    { to: '/status', label: 'Service status', icon: Activity },
  ];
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
        navItems={navItems(unread.data ?? 0)}
        headerActions={<UserMenu />}
        footer="EduConnect · Smart College Management and Parent Notification System"
      />
    </ToastProvider>
  );
}
