import { type Page, expect, test } from '@playwright/test';
import { PASSWORD, PORTAL, STAFF, USERS, openAs, openSignedOut, signIn } from './support';

const figures = (page: Page) => page.locator('[data-figures] p').first();

for (const [role, home] of [
  ['student', PORTAL],
  ['teacher', STAFF],
  ['admin', STAFF],
] as const) {
  test(`${role}: a dashboard that fails says so, and another try brings it in`, async ({
    browser,
  }) => {
    const { context, page } = await openAs(browser, role);
    const data = /\/api\/v1\/[^?]*dashboard/;
    await page.route(data, (route) => route.abort());
    await page.goto(`${home}/`);
    const again = page.getByRole('button', { name: 'Try again' }).first();
    await expect(again).toBeVisible();
    await expect(figures(page)).toBeHidden();
    await page.unroute(data);
    await again.click();
    await expect(figures(page)).toBeVisible();
    await expect(again).toBeHidden();
    await context.close();
  });
}

test('a page that cannot be fetched says why, and reloading brings it back', async ({
  browser,
}) => {
  const { context, page } = await openAs(browser, 'student');
  await page.goto(`${PORTAL}/`);
  await expect(figures(page)).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('link', { name: 'Fees', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'This page could not be loaded' })).toBeVisible();
  await expect(page.getByText('Check your connection')).toBeVisible();
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Reload page' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Fees/ })).toBeVisible();
  await context.close();
});

test('a session that runs out while the app is open leads to the login and says so', async ({
  browser,
}) => {
  const { context, page } = await openSignedOut(browser);
  await signIn(page, 'student');
  await expect(figures(page)).toBeVisible();
  // The short-lived key is refused and there is no cookie left to get a new one with.
  await context.clearCookies();
  await page.route(/\/api\/v1\/(?!auth)/, (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': PORTAL,
        'access-control-allow-credentials': 'true',
      },
      body: JSON.stringify({
        success: false,
        error: { code: 'token_expired', message: 'Your session has expired.' },
      }),
    }),
  );
  await page.getByRole('link', { name: 'Fees', exact: true }).first().click();
  await expect(page).toHaveURL(/\/login\?next=%2Ffees/);
  await expect(page.getByText(/sign in again to continue/i)).toBeVisible();
  await context.close();
});

test('logging in while the server is away says so and keeps the email', async ({ page }) => {
  // What a hosting service sends while the server starts: a page of its own, not our API's answer.
  await page.route('**/api/v1/auth/login', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'text/html',
      headers: {
        'access-control-allow-origin': PORTAL,
        'access-control-allow-credentials': 'true',
      },
      body: '<h1>Service unavailable</h1>',
    }),
  );
  await signIn(page, 'student');
  await expect(page.getByText('EduConnect is not available right now.')).toBeVisible();
  await expect(page.getByLabel('Email or mobile number')).toHaveValue(USERS.student.email);
  await page.unroute('**/api/v1/auth/login');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(figures(page)).toBeVisible();
});
