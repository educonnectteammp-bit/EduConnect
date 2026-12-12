import { expect, test as setup } from '@playwright/test';
import { type Who, USERS, signIn, stateFile } from './support';

// Sign in once per role and keep the session (tokens are in localStorage), so the
// journeys stay well under the API's sign-in rate limits.
for (const who of Object.keys(USERS) as Who[]) {
  setup(`sign in as ${who}`, async ({ page }) => {
    await signIn(page, who);
    await expect(page).not.toHaveURL(/\/login/);
    await page.context().storageState({ path: stateFile(who) });
  });
}
