import { type Browser, expect, test } from '@playwright/test';
import { PORTAL, STAFF, type Who, expectNoErrors, stateFile, unique } from './support';

// EduConnect AI (S-82..S-95). The API runs with a placeholder Groq setting (see
// playwright.config.ts): only questions the backend answers itself are asked.
async function as(browser: Browser, who: Who) {
  const context = await browser.newContext({ storageState: stateFile(who) });
  return { context, page: await context.newPage() };
}

test('an admin adds a knowledge source and sees the assistant settings', async ({ browser }) => {
  const title = `Library rules ${unique()}`;
  const { context, page } = await as(browser, 'admin');
  await page.goto(`${STAFF}/ai`);
  await expect(page.getByRole('heading', { name: 'EduConnect AI' }).first()).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /turn on educonnect ai/i })).toBeChecked();
  await page.getByRole('button', { name: 'Add source' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Paste text' }).check();
  await dialog.getByLabel('Title').fill(title);
  await dialog
    .getByRole('textbox', { name: 'Text' })
    .fill('The library opens at 8 am and closes at 6 pm.');
  await dialog
    .getByRole('button', { name: /add|save/i })
    .last()
    .click();
  await expect(page.getByRole('table', { name: 'Knowledge sources' })).toContainText(title);
  await expectNoErrors(page);
  await context.close();
});

test('a student asks EduConnect AI and gets the fixed refusal', async ({ browser }) => {
  const { context, page } = await as(browser, 'student');
  await page.goto(`${PORTAL}/ai`);
  await expect(page.getByText('Your smart college companion.')).toBeVisible();
  await expect(page.getByText(/provides assistance based on approved college/i)).toBeVisible();
  await page.getByLabel('Your question').fill('Please change my attendance to 90%');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText(/cannot change official academic or account records/i)).toBeVisible();
  // It is kept in the student's history and can be deleted for good.
  await expect(page.getByRole('complementary', { name: 'Your conversations' })).toContainText(
    'Please change my attendance',
  );
  await page.getByRole('button', { name: 'Clear conversation' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Conversation deleted.')).toBeVisible();
  await expectNoErrors(page);
  await context.close();
});

test('parents do not get EduConnect AI', async ({ browser }) => {
  const { context, page } = await as(browser, 'parent');
  await page.goto(`${PORTAL}/ai`);
  await expect(page.getByLabel('Your question')).toHaveCount(0);
  await context.close();
});
