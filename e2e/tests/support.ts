import { fileURLToPath } from 'node:url';
import { type Page, expect } from '@playwright/test';

export const STAFF = 'http://localhost:5183';
export const PORTAL = 'http://localhost:5184';

/**
 * The seed accounts of the local demo database (backend/database/seed.py) and the
 * test password every one of them has (backend/tests/support/db.py). They exist only in
 * the throwaway database this suite creates.
 */
export const PASSWORD = 'Test-Passw0rd-42';
export const USERS = {
  admin: { email: 'admin.a@educonnect.test', app: STAFF },
  teacher: { email: 'teacher1@educonnect.test', app: STAFF },
  parent: { email: 'parent1@educonnect.test', app: PORTAL },
  student: { email: 'student1@educonnect.test', app: PORTAL },
} as const;
export type Who = keyof typeof USERS;

/** Saved sessions live in e2e/.auth (git-ignored), wherever the run starts from. */
export const stateFile = (who: Who) =>
  fileURLToPath(new URL(`../.auth/${who}.json`, import.meta.url));

export async function signIn(page: Page, who: Who, password = PASSWORD) {
  const user = USERS[who];
  // The portal asks first whether you are a student or a parent (Phase 2).
  const role = who === 'student' || who === 'parent' ? `?role=${who}` : '';
  await page.goto(`${user.app}/login${role}`);
  await page.getByLabel('Email or mobile number').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

/** A unique suffix, so records created by one run never collide with another's. */
export const unique = () => Date.now().toString().slice(-6);

export async function expectNoErrors(page: Page) {
  await expect(page.getByRole('heading', { name: /something went wrong/i })).toHaveCount(0);
}
