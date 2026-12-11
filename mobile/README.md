# EduConnect mobile (optional, scaffold only)

The Android/iOS app is **future scope** in the synopsis (§8.1) and optional in the
approved stack. Nothing is generated or installed here yet, so no unverified native
dependencies sit in the repository.

## When this phase is approved
1. Generate the app with the current Expo SDK:
   ```bash
   npx create-expo-app@latest mobile --template blank-typescript
   ```
2. Keep it **outside** the npm workspaces in the root `package.json` (Expo manages its own
   React Native versions).
3. Reuse, don't copy:
   - Design tokens: `packages/ui/src/tokens.ts` (plain TypeScript object, no DOM).
   - API calls: `packages/api-client` (fetch-based, works in React Native).
4. Talk **only** to the Flask API (`/api/v1`). Sign in with Supabase Auth; store the
   session with `expo-secure-store`, never AsyncStorage.
5. Only public values in `app.config.ts` / EAS env: API base URL, Supabase URL and
   publishable (anon) key.
