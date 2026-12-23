import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page, expect } from '@playwright/test';

export const STAFF = 'http://localhost:5183';
export const PORTAL = 'http://localhost:5184';

/**
 * The seed accounts of the local demo database (backend/database/seed.py) and the
 * test password every one of them has (backend/tests/support/db.py). They exist only in
 * the throwaway database this suite creates.
 */
export const PASSWORD = 'Test-Passw0rd-42';
export const USERS = {
  super: { email: 'superadmin@educonnect.test', app: STAFF },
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

/** A page signed in as one of the seed accounts (sessions saved by auth.setup.ts). */
export async function openAs(browser: Browser, who: Who) {
  const context = await browser.newContext({ storageState: stateFile(who) });
  return { context, page: await context.newPage() };
}

/** A page with nobody signed in. */
export async function openSignedOut(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

/** What the local API prints instead of sending email (backend/tasks/local_demo.py). */
export const apiLog = fileURLToPath(new URL('../.auth/api.log', import.meta.url));

async function lastMail(pattern: RegExp, what: string) {
  let found = '';
  await expect
    .poll(
      () => {
        found = [...readFileSync(apiLog, 'utf8').matchAll(pattern)].at(-1)?.[1] ?? '';
        return found;
      },
      { message: `the local API should have printed ${what}` },
    )
    .not.toBe('');
  return found;
}

/** The 6-digit code last emailed to this address. */
export const lastCode = (email: string) =>
  lastMail(new RegExp(`ACCOUNT EMAIL ${email}: (\\d{6}) is your`, 'g'), `a code for ${email}`);

/** The verification link last emailed to this address. */
export const lastLink = (email: string) =>
  lastMail(new RegExp(`ACCOUNT EMAIL LINK ${email}: (\\S+)`, 'g'), `a link for ${email}`);

/** Lets people create accounts (Sign-up requests page), if that is not on yet. */
export async function openSignUps(browser: Browser) {
  const { context, page } = await openAs(browser, 'admin');
  await page.goto(`${STAFF}/signups`);
  const box = page.getByLabel('Let people create accounts');
  await expect(box).toBeVisible();
  if (!(await box.isChecked())) {
    await box.click();
    await expect(page.getByText('New accounts are turned on.')).toBeVisible();
  }
  await context.close();
}

/** Fills and sends the portal's sign-up form; ends on the waiting page, logged in. */
export async function signUpStudent(page: Page, name: string, email: string, phone: string) {
  await page.goto(`${PORTAL}/signup?role=student`);
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Mobile number').fill(phone);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Account Created Successfully!')).toBeVisible();
}
