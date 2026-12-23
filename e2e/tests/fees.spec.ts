import { type Page, expect, test } from '@playwright/test';
import { PORTAL, STAFF, openAs } from './support';

async function download(page: Page, name: string | RegExp) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name }).first().click(),
  ]);
  return file.suggestedFilename();
}

test('a payment is recorded, reaches the parent with a receipt, and can be reversed', async ({
  browser,
}) => {
  const office = await openAs(browser, 'admin');
  const page = office.page;
  await page.goto(`${STAFF}/fees`);
  await page
    .getByRole('link', { name: /Demo Student One/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Record payment' }).click();
  const dialog = page.getByRole('dialog');
  // More than the balance is refused and nothing is saved.
  await dialog.getByLabel('Amount (Rs.)').fill('99999');
  await dialog.getByRole('button', { name: /Record payment/ }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Amount (Rs.)').fill('1500');
  await dialog.getByLabel('Paid by', { exact: true }).selectOption({ label: 'Cash' });
  await dialog.getByRole('button', { name: /Record payment/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('₹8,500').first()).toBeVisible();
  expect(await download(page, /receipt/i)).toMatch(/\.pdf$/);

  const family = await openAs(browser, 'parent');
  await family.page.goto(`${PORTAL}/fees`);
  await family.page.getByRole('link', { name: /Demo Student One/ }).click();
  await expect(family.page.getByText('₹8,500').first()).toBeVisible();
  expect(await download(family.page, /receipt/i)).toMatch(/\.pdf$/);

  const row = page.getByRole('row').filter({ hasText: '₹1,500' });
  await row.getByRole('button', { name: /Reverse/ }).click();
  await dialog.getByLabel('Reason').fill('Entered twice');
  await dialog.getByRole('button', { name: 'Reverse payment' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('₹10,000').first()).toBeVisible();
  await family.page.reload();
  await expect(family.page.getByText('₹10,000').first()).toBeVisible();
  await family.context.close();
  await office.context.close();
});

test('a concession lowers what is owed', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'admin');
  await page.goto(`${STAFF}/fees`);
  await page
    .getByRole('link', { name: /Demo Student Two/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Add concession or waiver' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Amount (Rs.)').fill('1000');
  await dialog.getByLabel('Reason').fill('Merit scholarship, letter 12');
  await dialog.getByRole('button', { name: 'Approve adjustment' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('cell', { name: 'Merit scholarship, letter 12' })).toBeVisible();
  await expect(page.getByText('₹14,000').first()).toBeVisible();
  await context.close();
});

test('reports are filtered and downloaded as CSV and PDF', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'admin');
  await page.goto(`${STAFF}/reports/fee-pending`);
  await page.getByRole('button', { name: 'Run report' }).click();
  await expect(page.getByRole('row', { name: /Demo Student/ }).first()).toBeVisible();
  expect(await download(page, 'Download CSV')).toMatch(/\.csv$/);
  expect(await download(page, 'Download PDF')).toMatch(/\.pdf$/);
  await page.goto(`${STAFF}/fees/reports`);
  await expect(page.getByText(/Demo Student/).first()).toBeVisible();
  await page.getByText('Defaulters', { exact: true }).first().click();
  await expect(page).toHaveURL(/defaulters/);
  await page.goto(`${STAFF}/audit`);
  await expect(page.getByRole('row').nth(1)).toBeVisible();
  expect(await download(page, 'Download CSV')).toMatch(/\.csv$/);
  await context.close();
});
