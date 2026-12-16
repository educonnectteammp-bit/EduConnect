import { describe, expect, it } from 'vitest';
import { assertNoSecretsInPublicSettings, secretLookingPublicSettings } from './publicEnv';

describe('public settings never carry server secrets', () => {
  it('accepts the settings the apps really use', () => {
    expect(
      secretLookingPublicSettings({
        VITE_API_BASE_URL: 'https://api.example.org/api/v1',
        VITE_SUPABASE_URL: 'https://x.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'anon-public-key',
        EXPO_PUBLIC_API_BASE_URL: 'http://127.0.0.1:5056/api/v1',
        GROQ_API_KEY: 'gsk_not_public_so_not_checked_here',
      }),
    ).toEqual([]);
  });

  it('refuses a Groq key or other secret under a public name', () => {
    const env = {
      VITE_GROQ_API_KEY: 'gsk_abcdefghij',
      VITE_ANALYTICS: 'gsk_0123456789',
      EXPO_PUBLIC_DB: 'postgresql://u:p@h/db',
      VITE_SUPABASE_SERVICE_ROLE_KEY: 'x',
      VITE_EMPTY_SECRET: '',
    };
    expect(secretLookingPublicSettings(env)).toEqual([
      'EXPO_PUBLIC_DB',
      'VITE_ANALYTICS',
      'VITE_GROQ_API_KEY',
      'VITE_SUPABASE_SERVICE_ROLE_KEY',
    ]);
    expect(() => assertNoSecretsInPublicSettings(env)).toThrow(/VITE_GROQ_API_KEY/);
    expect(() => assertNoSecretsInPublicSettings(env)).not.toThrow(/gsk_/);
  });
});
