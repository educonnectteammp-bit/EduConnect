import { TopNavLayout, type NavItem } from '@educonnect/ui';
import { Activity, Home } from 'lucide-react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RouteErrorPage } from './pages/RouteErrorPage';
import { ServiceStatusPage } from './pages/ServiceStatusPage';

/** Only routes that exist are listed: no links to unbuilt screens. */
export const navItems: NavItem[] = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/status', label: 'Service status', icon: Activity },
];

export const routes: RouteObject[] = [
  {
    path: '/',
    element: (
      <TopNavLayout
        brand={{ name: 'EduConnect', caption: 'Parents & Students' }}
        navItems={navItems}
        footer="EduConnect · Smart College Management and Parent Notification System"
      />
    ),
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'status', element: <ServiceStatusPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
