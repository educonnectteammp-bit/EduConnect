/* eslint-disable react-refresh/only-export-components -- the provider and its hooks belong together */
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiClientError, type ApiClient } from './client';
import type { SessionStore } from './session';
import type { CurrentUser, Permission, Role, SignInApp } from './types';

export type AuthStatus = 'loading' | 'signed_out' | 'signed_in' | 'unavailable';

export interface AuthContextValue {
  /** The API client this provider signs in with (for screens shared between apps). */
  api: ApiClient;
  /** Which app this is (staff, portal or mobile). */
  app: SignInApp;
  status: AuthStatus;
  user: CurrentUser | null;
  /** Why the last session ended (e.g. "session_revoked", "account_disabled"). */
  endReason: string | null;
  /** `remember: false` keeps the session only until the browser closes (web). */
  signIn(email: string, password: string, options?: { remember?: boolean }): Promise<CurrentUser>;
  signOut(scope?: 'local' | 'global'): Promise<void>;
  /** Re-read /me (after a profile change) or retry after "unavailable". */
  reload(): Promise<void>;
  can(permission: Permission): boolean;
  hasRole(...roles: Role[]): boolean;
}

/** endReason after the user chose "Sign out" (not an expiry or revocation). */
export const SIGNED_OUT_BY_USER = 'signed_out_by_user';

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  api: ApiClient;
  session: SessionStore;
  /** Which app this is; the API refuses roles that belong to the other app. */
  app: SignInApp;
  children: ReactNode;
}

/**
 * Holds who is signed in. The user (role, permissions, institution) always comes
 * from GET /me; it is used to decide what to show, never as proof of access: the
 * API checks every request on its own.
 */
export function AuthProvider({ api, session, app, children }: AuthProviderProps) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>(session.get() ? 'loading' : 'signed_out');
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [endReason, setEndReason] = useState<string | null>(null);
  const userRef = useRef<CurrentUser | null>(null);
  userRef.current = user;

  const signedOut = useCallback(
    (reason: string | null) => {
      setUser(null);
      setStatus('signed_out');
      setEndReason(reason);
      // Never show one user's cached data to the next.
      queryClient.clear();
    },
    [queryClient],
  );

  const load = useCallback(async () => {
    if (!session.get()) {
      // Nobody signed in yet: nothing cached belongs to a user, so keep the cache.
      // Clearing it here would drop queries public pages start on mount (sign-up).
      setUser(null);
      setStatus('signed_out');
      return;
    }
    setStatus('loading');
    try {
      const me = await api.me();
      setUser(me);
      setStatus('signed_in');
      setEndReason(null);
    } catch (error) {
      if (error instanceof ApiClientError && (error.isNetworkError || error.status >= 500)) {
        setStatus('unavailable');
      } else {
        session.clear();
        signedOut(error instanceof ApiClientError ? error.code : null);
      }
    }
  }, [api, session, signedOut]);

  useEffect(() => {
    void load();
  }, [load]);

  // Sign-out in another tab, or the API ending the session (revoked, disabled).
  useEffect(
    () =>
      session.subscribe((tokens) => {
        if (tokens === null && userRef.current !== null) signedOut('session_ended');
      }),
    [session, signedOut],
  );

  const signIn = useCallback(
    async (email: string, password: string, options?: { remember?: boolean }) => {
      session.setPersistent?.(options?.remember ?? true);
      const signedIn = await api.auth.login(email, password, app);
      queryClient.clear();
      setUser(signedIn);
      setStatus('signed_in');
      setEndReason(null);
      return signedIn;
    },
    [api, app, queryClient, session],
  );

  const signOut = useCallback(
    async (scope: 'local' | 'global' = 'local') => {
      userRef.current = null; // the session listener should not report "ended"
      await api.auth.logout(scope);
      // Marked so the route guard does not carry this user's page into ?next=.
      signedOut(SIGNED_OUT_BY_USER);
    },
    [api, signedOut],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      api,
      app,
      status,
      user,
      endReason,
      signIn,
      signOut,
      reload: load,
      can: (permission) => !!user?.permissions.includes(permission),
      hasRole: (...roles) => !!user && roles.includes(user.role),
    }),
    [api, app, status, user, endReason, signIn, signOut, load],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}

export type GateResult = 'loading' | 'unavailable' | 'signed_out' | 'forbidden' | 'allowed';

/** Decide whether the current user may see a screen (UI only; the API re-checks). */
export function useAuthGate(rule: { roles?: Role[]; permissions?: Permission[] } = {}): GateResult {
  const { status, user } = useAuth();
  if (status === 'loading') return 'loading';
  if (status === 'unavailable') return 'unavailable';
  if (status === 'signed_out' || !user) return 'signed_out';
  if (rule.roles && !rule.roles.includes(user.role)) return 'forbidden';
  if (rule.permissions && !rule.permissions.every((p) => user.permissions.includes(p))) {
    return 'forbidden';
  }
  return 'allowed';
}
