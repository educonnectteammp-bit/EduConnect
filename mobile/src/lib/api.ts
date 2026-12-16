import {
  createApiClient,
  createSessionStore,
  type ApiClient,
  type SessionStore,
} from '@educonnect/api-client';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { config } from './config';
import { hydrateSecureStorage, type HydratedStorage } from './secureSession';

export const SESSION_KEY = 'educonnect.session';

let storage: HydratedStorage | null = null;
let session: SessionStore | null = null;
let client: ApiClient | null = null;
const expiredListeners = new Set<(reason: string) => void>();

/** Loads the saved session from secure storage and builds the API client (once). */
export async function startApi(): Promise<ApiClient> {
  if (client) return client;
  storage = await hydrateSecureStorage(SecureStore, [SESSION_KEY]);
  session = createSessionStore(SESSION_KEY, storage);
  client = createApiClient({
    baseUrl: config.apiBaseUrl,
    session,
    timeoutMs: 20_000,
    fetchImpl: withDeviceName,
    onSessionExpired: (reason) => expiredListeners.forEach((l) => l(reason)),
  });
  return client;
}

/** Sign-in tells the server this phone's model, shown under signed-in devices (S-72). */
const withDeviceName: typeof fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.endsWith('/auth/login') && Device.modelName) {
    init = {
      ...init,
      headers: { ...(init?.headers as Record<string, string>), 'X-Device-Name': Device.modelName },
    };
  }
  return globalThis.fetch(input, init);
};

export function api(): ApiClient {
  if (!client) throw new Error('startApi() has not finished');
  return client;
}

export function sessionStore(): SessionStore {
  if (!session) throw new Error('startApi() has not finished');
  return session;
}

export function onSessionExpired(listener: (reason: string) => void): () => void {
  expiredListeners.add(listener);
  return () => expiredListeners.delete(listener);
}

export async function flushSession(): Promise<void> {
  await storage?.flush();
}

/** Bearer header for downloads made outside the client (documents, receipts). */
export function authHeaders(): Record<string, string> {
  const token = session?.get()?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Like authHeaders, after refreshing an access token that is about to expire. */
export async function freshAuthHeaders(): Promise<Record<string, string>> {
  const expiresAt = session?.get()?.expires_at ?? 0;
  if (expiresAt - Date.now() / 1000 < 90) await api().me(); // the client refreshes first
  return authHeaders();
}
