import { AuthProvider } from '@educonnect/api-client/react';
import { Outlet } from 'react-router';
import { api, session } from './lib/api';

/** Root route: makes the signed-in parent or student available to every screen. */
export function AppRoot() {
  return (
    <AuthProvider api={api} session={session} app="portal">
      <Outlet />
    </AuthProvider>
  );
}
