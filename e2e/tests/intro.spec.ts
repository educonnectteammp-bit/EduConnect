import { type Page, expect, test } from '@playwright/test';
import { PASSWORD, PORTAL, STAFF, USERS, openAs, openSignedOut } from './support';

/** Nothing stored: a visitor who has never opened EduConnect in this browser. */
test.use({ storageState: { cookies: [], origins: [] } });

const intro = (page: Page) => page.locator('#intro');
const roles = (page: Page) => page.getByRole('heading', { name: 'Welcome to EduConnect' });

test('the opening animation plays, then the real page takes over', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(PORTAL, { waitUntil: 'commit' });
  await expect(intro(page)).toBeVisible();
  await expect(roles(page)).toBeVisible(); // already there underneath
  await expect(intro(page)).toHaveCount(0);
  await expect(page).toHaveURL(`${PORTAL}/login`);

  // Choosing a role, Back, Forward and opening the address again do not bring it back.
  await page.getByRole('link', { name: /Student/ }).click();
  await expect(page.getByRole('heading', { name: 'Student Login' })).toBeVisible();
  await page.goBack();
  await expect(roles(page)).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/role=student/);
  await page.goto(PORTAL);
  await expect(roles(page)).toBeVisible();
  await expect(intro(page)).toBeHidden();
  expect(errors).toEqual([]);
});

for (const [site, address] of [
  ['staff', `${STAFF}/login`],
  ['portal', `${PORTAL}/login`],
  ['portal, role chosen', `${PORTAL}/login?role=student`],
]) {
  test(`every refresh of the login page plays the animation (${site})`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('educonnect.intro', '1'));
    await page.goto(address!);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(intro(page)).toBeHidden();
    for (let time = 0; time < 2; time++) {
      await page.reload({ waitUntil: 'commit' });
      await expect(intro(page)).toBeVisible();
      await expect(intro(page)).toHaveCount(0);
      await expect(page).toHaveURL(address!);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
  });
}

test('typing ends the animation, and nothing typed is lost', async ({ page }) => {
  await page.goto(`${STAFF}/login`, { waitUntil: 'commit' });
  const login = page.getByLabel('Email or mobile number');
  await expect(login).toBeFocused();
  await expect(intro(page)).toBeVisible();
  await page.keyboard.type('admin');
  await expect(intro(page)).toHaveCount(0, { timeout: 1000 });
  await expect(login).toHaveValue('admin');
});

test('a click ends the animation without pressing what is underneath', async ({ page }) => {
  await page.goto(`${PORTAL}/login`, { waitUntil: 'commit' });
  await expect(roles(page)).toBeVisible();
  const card = (await page.getByRole('link', { name: /Parent/ }).boundingBox())!;
  await page.mouse.click(card.x + card.width / 2, card.y + card.height / 2);
  await expect(intro(page)).toHaveCount(0, { timeout: 1000 });
  await expect(page).toHaveURL(`${PORTAL}/login`);
});

test('with reduced motion the logo stands still for a moment', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${PORTAL}/login`, { waitUntil: 'commit' });
  await expect(intro(page)).toBeVisible();
  const moving = await page.evaluate(() =>
    document
      .getAnimations()
      .map((a) => (a.effect as KeyframeEffect).target)
      .filter((el) => document.getElementById('intro')?.contains(el) && el?.id !== 'intro'),
  );
  expect(moving).toEqual([]);
  await expect(intro(page)).toHaveCount(0, { timeout: 2000 });
});

test('a signed-in student goes straight to the dashboard', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'student');
  // Even in a browser that has never shown the animation.
  await page.addInitScript(() => localStorage.removeItem('educonnect.intro'));
  const visited: string[] = [];
  page.on('framenavigated', (frame) => visited.push(new URL(frame.url()).pathname));
  await page.goto(PORTAL);
  await expect(page.getByRole('heading', { level: 1, name: /Good / })).toBeVisible();
  await expect(intro(page)).toBeHidden();
  await page.reload(); // nor does a refresh hold them up
  await expect(page.getByRole('heading', { level: 1, name: /Good / })).toBeVisible();
  await expect(intro(page)).toBeHidden();
  expect(visited).not.toContain('/login');
  await context.close();
});

test('a link to a page opens without the animation', async ({ page }) => {
  await page.goto(`${PORTAL}/fees`);
  await expect(page).toHaveURL(`${PORTAL}/login?next=%2Ffees`);
  await expect(roles(page)).toBeVisible();
  await expect(intro(page)).toBeHidden();
});

test('a server that does not answer is explained, and Try again works', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'student');
  await page.route('**/api/v1/**', () => undefined); // no answer at all
  await page.goto(PORTAL);
  await expect(page.getByText('Checking your session…')).toBeVisible();
  await expect(page.getByText('The server may be waking up.')).toBeVisible();
  await expect(page.getByRole('heading', { name: "We can't reach EduConnect" })).toBeVisible({
    timeout: 20_000,
  });
  await page.unroute('**/api/v1/**');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Good / })).toBeVisible();
  await context.close();
});

test('app code that cannot be fetched is said at once, with a way to reload', async ({
  browser,
}) => {
  const { context, page } = await openSignedOut(browser);
  await page.route('**/src/main.tsx*', (route) => route.abort());
  await page.goto(`${PORTAL}/login`);
  await expect(page.getByRole('heading', { name: 'EduConnect has not loaded yet' })).toBeVisible();
  await page.unroute('**/src/main.tsx*');
  await page.getByRole('link', { name: 'Reload the page' }).click();
  await expect(roles(page)).toBeVisible();
  await context.close();
});

test('on a touch phone: opening animation, login, and straight in the next time', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 780 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await page.goto(PORTAL, { waitUntil: 'commit' });
  await expect(intro(page)).toBeVisible();
  await expect(intro(page)).toHaveCount(0);
  await page.getByRole('link', { name: /Student/ }).tap();
  await page.getByLabel('Email or mobile number').fill(USERS.student.email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).tap();
  const greeting = (at: Page) => at.getByRole('heading', { level: 1, name: /Good / });
  await expect(greeting(page)).toBeVisible();
  await page.close();

  const later = await context.newPage();
  await later.goto(PORTAL);
  await expect(greeting(later)).toBeVisible();
  await expect(intro(later)).toBeHidden();
  await context.close();
});
