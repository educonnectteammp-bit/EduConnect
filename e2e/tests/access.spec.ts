import { expect, test } from '@playwright/test';
import { PASSWORD, PORTAL, STAFF, signIn } from './support';

// Signed-out visitors and wrong accounts (fresh browser, no saved session).
test('a wrong password is refused with a message', async ({ page }) => {
  await signIn(page, 'admin', `${PASSWORD}-wrong`);
  await expect(page.getByRole('alert')).toContainText(/password is incorrect/i);
  await expect(page).toHaveURL(/\/login/);
});

test('signed-out visitors are sent to the sign-in page', async ({ page }) => {
  await page.goto(`${STAFF}/students`);
  await expect(page).toHaveURL(/\/login/);
  await page.goto(`${PORTAL}/fees`);
  await expect(page).toHaveURL(/\/login/);
});

test('a parent account cannot sign in to the staff app', async ({ page }) => {
  await page.goto(`${STAFF}/login`);
  await page.getByLabel('Email or mobile number').fill('parent1@educonnect.test');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});
