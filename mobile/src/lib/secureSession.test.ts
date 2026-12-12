import { createSessionStore } from '@educonnect/api-client';
import { describe, expect, it } from 'vitest';
import { hydrateSecureStorage, type SecureBackend } from './secureSession';

function memoryBackend(initial: Record<string, string> = {}, failRead = false) {
  const data = new Map(Object.entries(initial));
  const backend: SecureBackend = {
    async getItemAsync(key) {
      if (failRead) throw new Error('keystore changed');
      return data.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      data.set(key, value);
    },
    async deleteItemAsync(key) {
      data.delete(key);
    },
  };
  return { backend, data };
}

const tokens = {
  access_token: 'a',
  refresh_token: 'r',
  expires_at: 4_000_000_000,
  token_type: 'bearer',
};

describe('secure session storage', () => {
  it('restores a saved session at start-up', async () => {
    const { backend } = memoryBackend({ 'educonnect.session': JSON.stringify(tokens) });
    const storage = await hydrateSecureStorage(backend, ['educonnect.session']);
    const session = createSessionStore('educonnect.session', storage);
    expect(session.get()?.access_token).toBe('a');
  });

  it('writes new tokens to secure storage and removes them on sign-out', async () => {
    const { backend, data } = memoryBackend();
    const storage = await hydrateSecureStorage(backend, ['educonnect.session']);
    const session = createSessionStore('educonnect.session', storage);
    session.set(tokens);
    await storage.flush();
    expect(JSON.parse(data.get('educonnect.session')!).refresh_token).toBe('r');
    session.clear();
    await storage.flush();
    expect(data.has('educonnect.session')).toBe(false);
    expect(session.get()).toBeNull();
  });

  it('starts signed out when the saved value cannot be read', async () => {
    const { backend } = memoryBackend({ 'educonnect.session': 'x' }, true);
    const storage = await hydrateSecureStorage(backend, ['educonnect.session']);
    expect(storage.getItem('educonnect.session')).toBeNull();
  });

  it('ignores a corrupt saved value', async () => {
    const { backend } = memoryBackend({ 'educonnect.session': '{not json' });
    const storage = await hydrateSecureStorage(backend, ['educonnect.session']);
    expect(createSessionStore('educonnect.session', storage).get()).toBeNull();
  });
});
