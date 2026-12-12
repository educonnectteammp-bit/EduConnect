import { ApiClientError, type CurrentUser } from '@educonnect/api-client';
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, flushSession, onSessionExpired, sessionStore, startApi } from './api';
import * as push from './push';

export type AppRole = 'family' | 'teacher';

interface AuthValue {
  ready: boolean;
  user: CurrentUser | null;
  role: AppRole | null;
  /** Shown on the sign-in screen after the server ended the session. */
  notice: string | null;
  signIn(email: string, password: string): Promise<void>;
  signOut(scope?: 'local' | 'global'): Promise<void>;
  refreshUser(): Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function roleOf(user: CurrentUser | null): AppRole | null {
  if (!user) return null;
  if (user.role === 'TEACHER') return 'teacher';
  if (user.role === 'PARENT' || user.role === 'STUDENT') return 'family';
  return null; // administrators are refused by the server for the mobile app
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let unsubscribe = () => {};
    (async () => {
      await startApi();
      unsubscribe = onSessionExpired(() => {
        setUser(null);
        setNotice('You were signed out. Please sign in again.');
        queryClient.clear();
      });
      if (sessionStore().get()) {
        try {
          const me = await api().me();
          if (alive) setUser(me);
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 401) sessionStore().clear();
          // Offline at start: stay signed out of the UI but keep the session for later.
        }
      }
      if (alive) setReady(true);
    })();
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [queryClient]);

  // Keep the push registration fresh (tokens can change); never prompts here.
  useEffect(() => {
    if (user) push.register(api(), { ask: false }).catch(() => undefined);
  }, [user]);

  const signIn = useCallback(async (email: string, password: string) => {
    setNotice(null);
    const signedIn = await api().auth.login(email.trim(), password, 'mobile');
    await flushSession();
    setUser(signedIn);
  }, []);

  const signOut = useCallback(
    async (scope: 'local' | 'global' = 'local') => {
      await push.unregister(api(), 'signed_out').catch(() => undefined);
      await api().auth.logout(scope);
      await flushSession();
      queryClient.clear();
      setUser(null);
    },
    [queryClient],
  );

  const refreshUser = useCallback(async () => {
    setUser(await api().me());
  }, []);

  const value = useMemo<AuthValue>(
    () => ({ ready, user, role: roleOf(user), notice, signIn, signOut, refreshUser }),
    [ready, user, notice, signIn, signOut, refreshUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth outside AuthProvider');
  return value;
}
