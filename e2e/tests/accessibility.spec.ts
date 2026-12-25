import { type Page, expect, test } from '@playwright/test';
import { PORTAL, openAs } from './support';

const figures = (page: Page) => page.locator('[data-figures] p').first();

test('every page has its own title, and a new page is named aloud', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'student');
  await page.goto(`${PORTAL}/`);
  await expect(page).toHaveTitle('Home · EduConnect');
  const spoken = page.locator('.app-shell > [aria-live]');
  await expect(spoken).toBeEmpty(); // the first page is read out by the screen reader itself
  await page.getByRole('link', { name: 'Fees', exact: true }).first().click();
  await expect(page).toHaveTitle('Fees · EduConnect');
  await expect(spoken).toHaveText('Fees page');
  await page.goBack();
  await expect(page).toHaveTitle('Home · EduConnect');
  await expect(spoken).toHaveText('Home page');
  await context.close();
});

test('the bars of a phone never cover what has the focus', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'parent');
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(`${PORTAL}/`);
  await expect(figures(page)).toBeVisible();
  const covered = [];
  for (let i = 0; i < 45; i++) {
    await page.keyboard.press('Tab');
    covered.push(
      await page.evaluate(() => {
        const e = document.activeElement!;
        if (!e.closest('main')) return null;
        const box = e.getBoundingClientRect();
        const top = document.querySelector('header')!.getBoundingClientRect().bottom;
        const bar = document.querySelector('nav.fixed')!.getBoundingClientRect().top;
        // Something taller than the space between the bars cannot fit; its top must show.
        const fits = box.height <= bar - top;
        return box.top >= top - 1 && (fits ? box.bottom : box.top) <= bar + 1
          ? null
          : e.textContent;
      }),
    );
  }
  expect(covered.filter(Boolean)).toEqual([]);
  await context.close();
});

test('a field shows the focus in high contrast mode too', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto(`${PORTAL}/login?role=student`);
  const email = page.getByLabel('Email or mobile number');
  await email.focus();
  expect(await email.evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('solid');
});
