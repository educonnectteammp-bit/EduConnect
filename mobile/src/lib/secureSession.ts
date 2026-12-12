/**
 * The signed-in session in the phone's secure storage (Android Keystore / iOS
 * Keychain via expo-secure-store), never in AsyncStorage. Only tokens are kept here;
 * every record shown comes from the API.
 *
 * The shared session store reads synchronously, so the value is loaded once at start-up
 * (hydrate) and kept in memory; writes go to secure storage in the background.
 */
import type { StorageLike } from '@educonnect/api-client';

export interface SecureBackend {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export interface HydratedStorage extends StorageLike {
  /** Resolves when pending writes have reached secure storage (tests, sign-out). */
  flush(): Promise<void>;
}

export async function hydrateSecureStorage(
  backend: SecureBackend,
  keys: string[],
): Promise<HydratedStorage> {
  const cache = new Map<string, string>();
  for (const key of keys) {
    try {
      const value = await backend.getItemAsync(key);
      if (value !== null) cache.set(key, value);
    } catch {
      // Unreadable after a restore to another phone: start signed out.
      await backend.deleteItemAsync(key).catch(() => undefined);
    }
  }
  let pending: Promise<unknown> = Promise.resolve();
  const queue = (work: () => Promise<void>) => {
    pending = pending.then(work).catch(() => undefined);
  };
  return {
    getItem: (key) => cache.get(key) ?? null,
    setItem(key, value) {
      cache.set(key, value);
      queue(() => backend.setItemAsync(key, value));
    },
    removeItem(key) {
      cache.delete(key);
      queue(() => backend.deleteItemAsync(key));
    },
    flush: () => pending.then(() => undefined),
  };
}
