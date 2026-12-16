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
  /**
   * "Remember me": true keeps the next session after the browser closes; false keeps it
   * only until the browser closes (web). Stores without a second storage ignore it.
   */
  setPersistent?(persistent: boolean): void;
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

function defaultTransientStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * A session store persisted under `key` and kept in sync between browser tabs
 * (signing out in one tab signs out the others). A session started without
 * "Remember me" lives in `transient` storage (sessionStorage: this tab, until the
 * browser closes) instead.
 */
export function createSessionStore(
  key: string,
  storage: StorageLike | null = defaultStorage(),
  transient: StorageLike | null = storage ? defaultTransientStorage() : null,
): SessionStore {
  const listeners = new Set<SessionListener>();

  function readFrom(from: StorageLike | null): AuthTokens | null {
    try {
      const raw = from?.getItem(key);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      return isTokens(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  const remembered = readFrom(storage);
  const forTab = remembered ? null : readFrom(transient);
  /** Where the current session is written. */
  let persistent = !forTab;
  let current = remembered ?? forTab;

  function read(): AuthTokens | null {
    return persistent ? readFrom(storage) : readFrom(transient);
  }

  function remove(from: StorageLike | null) {
    try {
      from?.removeItem(key);
    } catch {
      /* ignore */
    }
  }

  function emit() {
    for (const listener of listeners) listener(current);
  }

  // Browsers only: React Native has a window object without DOM events.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event) => {
      // Only the remembered session is shared between tabs.
      if (event.key !== key || !persistent) return;
      current = read();
      emit();
    });
  }

  return {
    get: () => current,
    set(tokens) {
      current = tokens;
      const target = persistent || !transient ? storage : transient;
      try {
        target?.setItem(key, JSON.stringify(tokens));
      } catch {
        /* quota or privacy mode: keep the in-memory copy */
      }
      if (target !== transient) remove(transient);
      if (target !== storage) remove(storage);
      emit();
    },
    clear() {
      if (current === null) return;
      current = null;
      remove(storage);
      remove(transient);
      emit();
    },
    setPersistent(value) {
      persistent = value;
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
