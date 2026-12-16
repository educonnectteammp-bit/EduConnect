/**
 * Settings starting with VITE_ (web) or EXPO_PUBLIC_ (phone) are copied into the app
 * that every visitor downloads, so they must never hold a server secret: the Groq key
 * (A-208), the Supabase service-role key, database URLs or signing secrets. The web
 * builds refuse to start when one looks like a secret (STUDENT_SECURITY_REVIEW §5).
 */
const SECRET_NAME = /GROQ|SERVICE_ROLE|SECRET|PRIVATE|PASSWORD|DATABASE_URL|API_KEY/i;
const SECRET_VALUE =
  /^(gsk_|sk-|sk_live_|-----BEGIN)|^eyJ[\w-]+\.eyJ[\w-]+\.|"role"\s*:\s*"service_role"|^postgres(ql)?:\/\//;

/** Names of public settings that look like secrets (empty when all are fine). */
export function secretLookingPublicSettings(env: Record<string, string | undefined>): string[] {
  return Object.entries(env)
    .filter(([name]) => /^(VITE_|EXPO_PUBLIC_)/.test(name))
    .filter(([name, value]) => {
      if (!value) return false;
      if (SECRET_VALUE.test(value.trim())) return true;
      // The Supabase anon key is public by design; any other key-like name is not.
      return SECRET_NAME.test(name) && !/SUPABASE_ANON_KEY$/.test(name);
    })
    .map(([name]) => name)
    .sort();
}

export function assertNoSecretsInPublicSettings(env: Record<string, string | undefined>): void {
  const found = secretLookingPublicSettings(env);
  if (found.length) {
    throw new Error(
      `These public settings look like server secrets and would be shipped to every visitor: ${found.join(', ')}. ` +
        'Keep keys such as GROQ_API_KEY on the API server only.',
    );
  }
}
