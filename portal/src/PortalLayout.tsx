import { STRINGS } from '@educonnect/api-client';
import { useAuth } from '@educonnect/api-client/react';
import { UserMenu } from '@educonnect/screens';
import { AppShell, NavCount, ToastProvider } from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { Bell as BellIcon } from 'lucide-react';
import { isLimitedPath } from '@educonnect/screens';
import { Link } from 'react-router';
import { api, brand } from './lib/api';
import { inboxKey } from './lib/portal';
import { portalNav } from './nav';

/** The bell in the header (S-15): opens the Inbox and shows the unread count. */
function Bell({ unread }: { unread: number }) {
  return (
    <Link
      to="/inbox"
      aria-label={STRINGS.nav.notifications(unread)}
      className="relative inline-flex size-11 items-center justify-center rounded-control text-ink-muted hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-600"
    >
      <BellIcon className="size-5" aria-hidden />
      <NavCount value={unread} className="absolute -top-0.5 -right-0.5" />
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
      <AppShell
        mobileNav="tabs"
        pace={user?.role === 'PARENT' ? 'calm' : undefined}
        brand={brand}
        navItems={portalNav
          .filter((item) => !item.studentOnly || user?.role === 'STUDENT')
          .filter((item) => !user?.limited || isLimitedPath(item.to))
          .map((item) => (item.to === '/inbox' ? { ...item, badge: unread.data ?? 0 } : item))}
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
