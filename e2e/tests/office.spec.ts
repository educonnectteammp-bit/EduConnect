import { expect, test } from '@playwright/test';
import { STAFF, stateFile, unique } from './support';

test.use({ storageState: stateFile('admin') });

test('the office adds a student, with the form checking required fields', async ({ page }) => {
  const enrollment = `25E${unique()}`;
  await page.goto(`${STAFF}/students`);
  await page.getByRole('button', { name: 'Add student' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Create student' }).click();
  // Nothing is saved while required fields are empty.
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Enrollment no. *').fill(enrollment);
  await dialog.getByLabel('Full name *').fill('Playwright Student');
  await dialog.getByLabel('Course *').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Create student' }).click();
  await expect(dialog).toBeHidden();
  await page.goto(`${STAFF}/students`);
  const search = page.getByRole('search');
  await search.getByRole('searchbox').fill(enrollment);
  await search.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('link', { name: 'Playwright Student' })).toBeVisible();
});

test('the shortage report lists the student below the threshold', async ({ page }) => {
  await page.goto(`${STAFF}/reports/attendance-shortage`);
  await page
    .getByRole('button', { name: /run|show|view/i })
    .first()
    .click();
  await expect(page.getByRole('cell', { name: 'Demo Student Two' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Demo Student One' })).toHaveCount(0);
});

test('fee records and the notification log open with real data', async ({ page }) => {
  await page.goto(`${STAFF}/fees`);
  await expect(page.getByRole('cell', { name: /Demo Student/ }).first()).toBeVisible();
  await page.goto(`${STAFF}/notifications/log`);
  await expect(page.getByRole('table')).toBeVisible();
});
