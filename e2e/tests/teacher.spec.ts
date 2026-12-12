import { expect, test } from '@playwright/test';
import { STAFF, stateFile } from './support';

test.use({ storageState: stateFile('teacher') });

test('a teacher records attendance for an assigned class', async ({ page }) => {
  await page.goto(`${STAFF}/attendance`);
  await page.getByLabel('Lecture').selectOption({ label: 'Period 4' });
  await page.getByRole('button', { name: 'Mark all present' }).click();
  await page
    .getByRole('radiogroup', { name: 'Attendance for Demo Student Two' })
    .getByLabel('Absent')
    .check({ force: true });
  await page.getByRole('button', { name: 'Save attendance' }).click();
  await expect(page.getByText('Saved').first()).toBeVisible();
});

test('a teacher cannot open the office screens', async ({ page }) => {
  await page.goto(`${STAFF}/fees`);
  await expect(page.getByRole('cell', { name: /Demo Student/ })).toHaveCount(0);
});
