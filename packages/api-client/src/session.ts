/**
 * Where the signed-in user's tokens live between page loads.
 *
 * Only the auth session is stored here (access token, refresh token, expiry). It
 * is not a data store: every record shown in the apps is fetched from the API.
 * See docs/architecture/decisions.md (ADR-007) for why browser storage is used and
 * how the risk is limited (short-lived access tokens, rotating refresh tokens,
 * server-side session revocation, no third-party scripts).
 */

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
  token_type: 'bearer';
  expires_in: number;
  /** Unix seconds. */
  expires_at: number;
}

export type SessionListener = (tokens: AuthTokens | null) => void;

export interface SessionStore {
  get(): AuthTokens | null;
  set(tokens: AuthTokens): void;
  clear(): void;
  subscribe(listener: SessionListener): () => void;
}

/** Synchronous key-value storage (localStorage, or the mobile app's Secure Store cache). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function isTokens(value: unknown): value is AuthTokens {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.access_token === 'string' &&
    typeof v.refresh_token === 'string' &&
    typeof v.expires_at === 'number'
  );
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null; // storage disabled (privacy mode): the session lasts for this page only
  }
}

/**
 * A session store persisted under `key` and kept in sync between browser tabs
 * (signing out in one tab signs out the others).
 */
export function createSessionStore(
  key: string,
  storage: StorageLike | null = defaultStorage(),
): SessionStore {
  const listeners = new Set<SessionListener>();

  function read(): AuthTokens | null {
    try {
      const raw = storage?.getItem(key);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      return isTokens(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  let current = read();

  function emit() {
    for (const listener of listeners) listener(current);
  }

  // Browsers only: React Native has a window object without DOM events.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event) => {
      if (event.key !== key) return;
      current = read();
      emit();
    });
  }

  return {
    get: () => current,
    set(tokens) {
      current = tokens;
      try {
        storage?.setItem(key, JSON.stringify(tokens));
      } catch {
        /* quota or privacy mode: keep the in-memory copy */
      }
      emit();
    },
    clear() {
      if (current === null) return;
      current = null;
      try {
        storage?.removeItem(key);
      } catch {
        /* ignore */
      }
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** A store that never persists (tests, or apps that must not use storage). */
export function createMemorySessionStore(): SessionStore {
  return createSessionStore('memory', null);
}
