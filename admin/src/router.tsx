import { Badge, SidebarLayout, type NavItem } from '@educonnect/ui';
import { Activity, LayoutDashboard } from 'lucide-react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { env } from './lib/env';
import { NotFoundPage } from './pages/NotFoundPage';
import { OverviewPage } from './pages/OverviewPage';
import { RouteErrorPage } from './pages/RouteErrorPage';
import { SystemStatusPage } from './pages/SystemStatusPage';

/** Only routes that exist are listed: no links to unbuilt screens. */
export const navItems: NavItem[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/system', label: 'System status', icon: Activity },
];

export const routes: RouteObject[] = [
  {
    path: '/',
    element: (
      <SidebarLayout
        brand={{ name: 'EduConnect', caption: 'Staff dashboard' }}
        navItems={navItems}
        headerActions={env.isProduction ? null : <Badge tone="warning">{env.mode}</Badge>}
        footer="EduConnect · Smart College Management"
      />
    ),
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <OverviewPage /> },
      { path: 'system', element: <SystemStatusPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
