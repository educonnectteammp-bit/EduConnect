import type { Permission, Role } from '@educonnect/api-client';
import { SIGNED_OUT_BY_USER, useAuth, useAuthGate } from '@educonnect/api-client/react';
import { Button, buttonStyles, StatusPage } from '@educonnect/ui';
import { CloudOff, GraduationCap } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { isLimitedPath } from './accountState';

export interface RequireAuthProps {
  /** Allowed roles (any of). Omit to allow every signed-in user of this app. */
  roles?: Role[];
  /** Required permissions (all of). */
  permissions?: Permission[];
  /** Content to protect; defaults to the matched child route. */
  children?: ReactNode;
}

/**
 * Route guard. It only decides what the browser shows: the API authorizes every
 * request on its own, so hiding a screen is never the security boundary.
 */
export function RequireAuth({ roles, permissions, children }: RequireAuthProps) {
  const gate = useAuthGate({ roles, permissions });
  const { reload, signOut, endReason, user } = useAuth();
  const location = useLocation();

  switch (gate) {
    case 'loading':
      return (
        <div
          role="status"
          className="flex min-h-[80vh] flex-col items-center justify-center gap-5 text-sm text-ink-muted"
        >
          <span
            aria-hidden
            className="flex size-14 animate-pulse items-center justify-center rounded-card bg-linear-to-br from-accent-base to-accent-strong text-[#25243a] shadow-raised"
          >
            <GraduationCap className="size-7" strokeWidth={2.25} />
          </span>
          Checking your session…
        </div>
      );
    case 'unavailable':
      return (
        <StatusPage
          icon={CloudOff}
          tone="warning"
          title="We can't reach EduConnect"
          description="Your session is safe, but the server did not answer. Check your connection and try again."
          action={<Button onClick={() => void reload()}>Try again</Button>}
        />
      );
    case 'signed_out': {
      // After an explicit sign-out the next person to sign in starts at home, not
      // on the page the previous user had open.
      const next = `${location.pathname}${location.search}`;
      const target =
        next === '/' || endReason === SIGNED_OUT_BY_USER
          ? '/login'
          : `/login?next=${encodeURIComponent(next)}`;
      return <Navigate to={target} replace />;
    }
    case 'forbidden':
      return (
        <StatusPage
          code="403"
          title="You don't have access to this page"
          description="Your account's role does not include this area. If you need it, ask your college administrator."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link to="/" className={buttonStyles()}>
                Go to home
              </Link>
              <Button variant="secondary" onClick={() => void signOut()}>
                Sign out
              </Button>
            </div>
          }
        />
      );
    default:
      // Waiting for approval: the API refuses college data, so only the home page
      // (with the waiting card), settings and messages are offered.
      if (user?.limited && !isLimitedPath(location.pathname)) return <Navigate to="/" replace />;
      return <>{children ?? <Outlet />}</>;
  }
}
