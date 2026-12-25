import { type Page, expect, test } from '@playwright/test';
import { PASSWORD, PORTAL, USERS, openSignUps } from './support';

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', { level: 1, name });

test('a role opens its login without a page load, and Back, Forward and reload keep it', async ({
  page,
}) => {
  await page.goto(`${PORTAL}/login`);
  await page.evaluate(() => Object.assign(window, { sameDocument: true }));
  await page.getByRole('link', { name: /Parent/ }).click();
  await expect(heading(page, 'Parent Login')).toBeVisible();
  await expect(page.getByLabel('Email or mobile number')).toBeFocused();
  // Typing works at once, also while the cards are still changing places.
  await page.keyboard.type('someone@educonnect.test');
  await expect(page.getByLabel('Email or mobile number')).toHaveValue('someone@educonnect.test');

  await page.goBack();
  await expect(heading(page, 'Welcome to EduConnect')).toBeVisible();
  await page.goForward();
  await expect(heading(page, 'Parent Login')).toBeVisible();
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(heading(page, 'Forgot password?')).toBeVisible();
  await page.getByRole('link', { name: 'Back to Login' }).click();
  await expect(heading(page, 'Parent Login')).toBeVisible();
  expect(await page.evaluate(() => 'sameDocument' in window)).toBe(true);

  await page.reload();
  await expect(heading(page, 'Parent Login')).toBeVisible();
});

test('a wrong password is explained, the next try says "Logged in" and opens the dashboard', async ({
  page,
}) => {
  await page.goto(`${PORTAL}/login?role=student`);
  const password = page.getByLabel('Password', { exact: true });
  const button = page.getByRole('button', { name: 'Log in' });
  await button.click();
  await expect(page.getByText('Enter your password.')).toBeVisible();
  await page.getByLabel('Email or mobile number').fill(USERS.student.email);
  await password.fill('not-the-password-1');
  await button.click();
  await expect(page.getByRole('alert')).toContainText('Could not log in');
  await expect(password).toHaveValue('');

  // Every text the button shows, however short.
  await page.evaluate(() => {
    const seen: string[] = Object.assign(window, { seen: [] as string[] }).seen;
    new MutationObserver(() => {
      const text = document.querySelector('button[type=submit]')?.textContent;
      if (text && seen.at(-1) !== text) seen.push(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await password.fill(PASSWORD);
  await button.click();
  await expect(heading(page, /Good /)).toBeVisible();
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen).toContain('Logged in');
});

test('registration steps change without losing what was typed', async ({ browser, page }) => {
  await openSignUps(browser);
  await page.goto(`${PORTAL}/signup?role=parent`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Enter your full name.')).toBeVisible();
  await page.getByLabel('Full name').fill('Asha Rao');
  await page.getByLabel('Email').fill('asha.rao@educonnect.test');
  await page.getByLabel('Mobile number').fill('9876501234');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(heading(page, 'Link your child')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByLabel('Full name')).toHaveValue('Asha Rao');
  await expect(page.getByLabel('Mobile number')).toHaveValue('9876501234');
});

test('with reduced motion nothing on the sign-in screens moves or waits', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${PORTAL}/login`, { waitUntil: 'commit' });
  await expect(heading(page, 'Welcome to EduConnect')).toBeVisible();
  await page.getByRole('link', { name: /Student/ }).click();
  await expect(heading(page, 'Student Login')).toBeVisible();
  const moves = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a): a is CSSAnimation => a instanceof CSSAnimation)
      .map((a) => ({ name: a.animationName, ...a.effect!.getComputedTiming() }))
      // The change between two screens is still listed, but takes no time.
      .filter(({ name, delay, duration }) => (name === 'fade' ? delay !== 0 : duration !== 0))
      .map(({ name, delay, duration }) => ({ name, delay, duration })),
  );
  expect(moves).toEqual([]);
});
