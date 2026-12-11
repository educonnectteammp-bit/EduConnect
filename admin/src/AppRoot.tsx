import { AuthProvider } from '@educonnect/api-client/react';
import { Outlet, ScrollRestoration } from 'react-router';
import { api, session } from './lib/api';

/** Root route: makes the signed-in staff user available to every screen. */
export function AppRoot() {
  return (
    <AuthProvider api={api} session={session} app="staff">
      <Outlet />
      <ScrollRestoration />
    </AuthProvider>
  );
}
