import { useAuth } from '@educonnect/api-client/react';
import { isLimitedPath, UserMenu } from '@educonnect/screens';
import { AppShell, Badge, ToastProvider } from '@educonnect/ui';
import { useQuery } from '@tanstack/react-query';
import { HeaderSearch, InstitutionSwitcher, NotificationBell } from './components/HeaderTools';
import { useScopedInstitutionName } from './lib/useScopedInstitution';
import { brand } from './lib/api';
import { env } from './lib/env';
import { ADMINS, staffNav } from './nav';

export function StaffLayout() {
  const { api, user, can, hasRole } = useAuth();
  const scopedName = useScopedInstitutionName();
  const isAdmin = hasRole(...ADMINS);
  // Waiting sign-ups and parent links, for the badge (ADR-055). A super admin sees it
  // once a college is chosen; errors only hide the badge.
  const signups = useQuery({
    queryKey: ['admin', 'signups', 'summary'],
    queryFn: ({ signal }) => api.signups.summary(signal),
    enabled: can('signups.approve') && !!user?.institution,
    refetchInterval: 120_000,
    retry: false,
  });
  const waiting = signups.data ? signups.data.accounts_ready + signups.data.links : 0;
  const navItems = staffNav
    .filter(
      (item) =>
        (!item.roles || (user && item.roles.includes(user.role))) &&
        (!item.permission || can(item.permission)) &&
        (!item.anyPermission || item.anyPermission.some((p) => can(p))) &&
        // Waiting for approval: only the home page and the account settings.
        (!user?.limited || isLimitedPath(item.to)),
    )
    .map((item) => (item.to === '/signups' && waiting ? { ...item, badge: waiting } : item));
  const caption =
    user?.institution?.name ??
    (hasRole('SUPER_ADMIN') ? (scopedName ?? 'All colleges') : brand.caption);

  return (
    <ToastProvider>
      <AppShell
        mobileNav="drawer"
        pace={hasRole('TEACHER') ? 'quick' : 'plain'}
        brand={{ ...brand, caption }}
        navItems={navItems}
        headerContent={isAdmin && can('students.read') ? <HeaderSearch /> : null}
        headerActions={
          <>
            {env.isProduction ? null : (
              <span className="hidden md:inline-flex">
                <Badge tone="warning">{env.mode}</Badge>
              </span>
            )}
            {hasRole('SUPER_ADMIN') ? <InstitutionSwitcher /> : null}
            <NotificationBell />
            <UserMenu />
          </>
        }
        footer="EduConnect · Smart College Management"
      />
    </ToastProvider>
  );
}
