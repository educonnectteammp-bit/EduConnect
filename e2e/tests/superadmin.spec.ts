import { expect, test } from '@playwright/test';
import {
  PASSWORD,
  PORTAL,
  STAFF,
  openSignUps,
  openSignedOut,
  signIn,
  signUpStudent,
  unique,
} from './support';

test('the super admin signs in, adds a college and opens the platform pages', async ({
  browser,
}) => {
  const id = unique();
  const { context, page } = await openSignedOut(browser);
  await signIn(page, 'super');
  await expect(page).not.toHaveURL(/login/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto(`${STAFF}/colleges`);
  await page.getByRole('button', { name: 'Add college' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/name/i).first().fill(`Test College ${id}`);
  await dialog.getByLabel(/Code/).fill(`TC-${id}`);
  await dialog
    .getByRole('button', { name: /add|create|save/i })
    .last()
    .click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`Test College ${id}`).first()).toBeVisible();

  // Give the new college an administrator, then hand it to someone else.
  await page.goto(`${STAFF}/administrators`);
  await page.getByRole('button', { name: 'Add administrator' }).click();
  const add = page.getByRole('dialog', { name: 'Add administrator' });
  await add.getByLabel('College').selectOption({ label: `Test College ${id} (TC-${id})` });
  await add.getByLabel('Full name').fill(`First ${id}`);
  await add.getByLabel('Email').fill(`first.${id}@educonnect.test`);
  await add.getByRole('button', { name: 'Add and send email' }).click();
  await page.getByRole('button', { name: `Manage First ${id}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Replace' }).click();
  const replace = page.getByRole('dialog', { name: `Replace First ${id}` });
  await replace.getByLabel('Full name').fill(`Second ${id}`);
  await replace.getByLabel('Email').fill(`second.${id}@educonnect.test`);
  await replace.getByRole('button', { name: 'Replace administrator' }).click();
  await expect(page.getByRole('button', { name: `Manage Second ${id}` })).toBeVisible();
  await expect(page.getByRole('button', { name: `Manage First ${id}` })).toHaveCount(0);

  for (const path of ['roles', 'system', 'audit', 'users']) {
    await page.goto(`${STAFF}/${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: /not found|don't have access/i })).toHaveCount(
      0,
    );
  }
  await context.close();
});

test('a password is changed on the account page, and only the new one works', async ({
  browser,
}) => {
  // A new account, so the seed accounts keep the password the other tests use.
  const email = `changer${unique()}@educonnect.test`;
  const next = `Changed-${PASSWORD}`;
  await openSignUps(browser);
  const { context, page } = await openSignedOut(browser);
  await signUpStudent(page, 'Password Changer', email, `95${unique()}03`);

  await page.goto(`${PORTAL}/account`);
  await page.getByLabel('Current password').fill(PASSWORD);
  await page.getByLabel('New password', { exact: true }).fill(next);
  await page.getByLabel('Confirm new password').fill(next);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText(/password (was |is )?(changed|updated)/i).first()).toBeVisible();
  await context.clearCookies();
  await page.evaluate(() => localStorage.clear());

  await page.goto(`${PORTAL}/login?role=student`);
  await page.getByLabel('Email or mobile number').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill(next);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).not.toHaveURL(/login/);
  await context.close();
});
