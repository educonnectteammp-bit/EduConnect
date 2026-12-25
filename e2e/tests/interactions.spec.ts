import { type Page, expect, test } from '@playwright/test';
import { PORTAL, STAFF, openAs } from './support';

const dialog = (page: Page) => page.locator('dialog[open]');

test('closing a dialog returns to the button that opened it, and the page can be used at once', async ({
  browser,
}) => {
  const { context, page } = await openAs(browser, 'admin');
  // On the page only while open, and always on the page: both kinds.
  for (const [path, name] of [
    ['/academics/courses', 'Add course'],
    ['/teachers', 'Add teacher'],
    ['/exams', 'Create examination'],
  ] as const) {
    await page.goto(STAFF + path);
    const button = page.locator('main').getByRole('button', { name, exact: true }).first();
    for (const close of ['Escape', 'Cancel']) {
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(dialog(page)).toBeVisible();
      await expect(dialog(page).locator(':focus')).toHaveCount(1);
      if (close === 'Escape') await page.keyboard.press('Escape');
      else await dialog(page).getByRole('button', { name: 'Cancel' }).click();
      await expect(button).toBeFocused();
    }
  }

  // Nothing of it is left, and a click during the fade already reaches the page.
  const add = page.locator('main').getByRole('button', { name: 'Create examination' }).first();
  const at = (await add.boundingBox())!;
  await add.click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog', { hasText: /./ })).toHaveCount(0);
  await context.close();
});

test('the menu of a phone slides away and gives the focus back', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'teacher');
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(`${STAFF}/`);
  const menu = page.getByRole('button', { name: 'Open menu' });
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('link', { name: 'My classes' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await expect(page.locator('dialog.drawer')).toBeHidden();
  await menu.click();
  await dialog(page).getByRole('link', { name: 'My classes' }).click();
  await expect(page).toHaveURL(`${STAFF}/classes`);
  await expect(page.locator('dialog.drawer')).toBeHidden();
  await context.close();
});

test('with reduced motion dialogs and panels are gone at once', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'admin');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${STAFF}/academics/courses`);
  await page.getByRole('button', { name: 'Add course' }).first().click();
  await expect(dialog(page)).toBeVisible();
  const left = await page.evaluate(async () => {
    const box = document.querySelector('dialog[open]')!;
    box.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    const start = performance.now();
    while (box.isConnected && getComputedStyle(box).display !== 'none')
      await new Promise(requestAnimationFrame);
    return performance.now() - start;
  });
  expect(left).toBeLessThan(100);
  await context.close();
});

test('a click right after typing an incomplete email is not lost', async ({ page }) => {
  await page.goto(`${PORTAL}/login?role=student`);
  const email = page.getByLabel('Email or mobile number');
  await email.fill('someone');
  const link = page.getByRole('link', { name: 'Forgot password?' });
  const at = (await link.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await expect(email).not.toBeFocused();
  await page.waitForTimeout(80); // as long as a finger holds a mouse button
  await page.mouse.up();
  await expect(page.getByRole('heading', { level: 1, name: 'Forgot password?' })).toBeVisible();

  // The message itself is still there for whoever leaves the field.
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Student Login' })).toBeVisible();
  await email.fill('someone');
  await page.keyboard.press('Tab');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
});
