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

test('a teacher corrects saved attendance and the change is kept in the history', async ({
  page,
}) => {
  await page.goto(`${STAFF}/attendance/records`);
  await page.getByRole('link', { name: /· L1$/ }).first().click();
  await page.getByRole('link', { name: 'Correct attendance' }).click();
  const row = page.getByRole('radiogroup', { name: 'Attendance for Demo Student One' });
  const absent = row.getByRole('radio', { name: 'Absent' });
  const next = (await absent.isChecked()) ? 'Present' : 'Absent';
  await row.getByRole('radio', { name: next }).check({ force: true });
  const reason = page.getByLabel('Reason for the change');
  if (await reason.isVisible()) await reason.fill('Marked by mistake');
  await page.getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByText(/saved|updated/i).first()).toBeVisible();
  await page.goto(`${STAFF}/attendance/records`);
  await page.getByRole('link', { name: /· L1$/ }).first().click();
  await expect(page.getByText('No changes recorded')).toHaveCount(0);
});
