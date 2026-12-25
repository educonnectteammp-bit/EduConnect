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
import { isUnreachable, type StartState } from './splash';

export type AppRole = 'family' | 'teacher';

interface AuthValue {
  /** The saved session at start-up: being checked, settled, or the server did not answer. */
  start: StartState;
  /** Checks the saved session again after the server did not answer. */
  retry(): void;
  user: CurrentUser | null;
  role: AppRole | null;
  /** Shown on the sign-in screen after the server ended the session. */
  notice: string | null;
  signIn(email: string, password: string): Promise<void>;
  /** The account was just made and the API already returned its session (design v3). */
  signedUp(user: CurrentUser, welcome: string): Promise<void>;
  /** "Account Created Successfully! Welcome to EduConnect!" until the home page shows it. */
  welcome: string | null;
  clearWelcome(): void;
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
  const [start, setStart] = useState<StartState>('checking');
  const [attempt, setAttempt] = useState(0);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [welcome, setWelcome] = useState<string | null>(null);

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
          // Offline at start: keep the session and say so, with a way to try again.
          else if (isUnreachable(error)) {
            if (alive) setStart('unreachable');
            return;
          }
        }
      }
      if (alive) setStart('ready');
    })();
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [queryClient, attempt]);

  const retry = useCallback(() => {
    setStart('checking');
    setAttempt((count) => count + 1);
  }, []);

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

  const signedUp = useCallback(
    async (newUser: CurrentUser, message: string) => {
      setNotice(null);
      await flushSession(); // the client already holds the tokens; keep them on the phone
      queryClient.clear();
      setWelcome(message);
      setUser(newUser);
    },
    [queryClient],
  );
  const clearWelcome = useCallback(() => setWelcome(null), []);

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
    () => ({
      start,
      retry,
      user,
      role: roleOf(user),
      notice,
      signIn,
      signedUp,
      welcome,
      clearWelcome,
      signOut,
      refreshUser,
    }),
    [start, retry, user, notice, signIn, signedUp, welcome, clearWelcome, signOut, refreshUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth outside AuthProvider');
  return value;
}
