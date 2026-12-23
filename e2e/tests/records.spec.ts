import { type Page, expect, test } from '@playwright/test';
import { STAFF, stateFile, unique } from './support';

test.use({ storageState: stateFile('admin') });

const id = unique();

async function search(page: Page, text: string) {
  const form = page.getByRole('search');
  await form.getByRole('searchbox').fill(text);
  await form.getByRole('button', { name: 'Search' }).click();
}

/** Fills an open dialog and presses its button; the dialog closes only when it was saved. */
async function save(page: Page, button: string | RegExp) {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toBeHidden();
}

test('students are imported from a file, then searched, sorted, filtered and paged', async ({
  page,
}) => {
  const rows = Array.from({ length: 30 }, (_, i) => {
    const no = String(i + 1).padStart(2, '0');
    return `IMP${id}${no},Imported ${id} Student ${no},CO-DIP`;
  });
  await page.goto(`${STAFF}/students/import`);
  const [template] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download template' }).click(),
  ]);
  expect(template.suggestedFilename()).toMatch(/\.(csv|xlsx)$/);
  await page.locator('input[type=file]').setInputFiles({
    name: 'students.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['enrollment_no,full_name,course_code', ...rows].join('\n')),
  });
  // The file is checked at once; nothing is saved before "Import".
  await expect(page.getByRole('heading', { name: '2. Check the report' })).toBeVisible();
  await page.getByRole('button', { name: /^Import 30/ }).click();
  await expect(page.getByRole('heading', { name: 'Import finished' })).toBeVisible();

  await page.goto(`${STAFF}/students`);
  await search(page, `IMP${id}`);
  const table = page.getByRole('table', { name: /students/i });
  await expect(table.getByRole('link', { name: `Imported ${id} Student 01` })).toBeVisible();
  const next = page.getByRole('button', { name: 'Next page' });
  await next.click();
  await expect(table.getByRole('link', { name: `Imported ${id} Student 30` })).toBeVisible();
  await expect(table.getByRole('link', { name: `Imported ${id} Student 01` })).toHaveCount(0);
  await expect(next).toBeDisabled();
  await page.getByRole('button', { name: 'Previous page' }).click();
  await table.getByRole('button', { name: /^Name/ }).click();
  await expect(table.getByRole('link').first()).toHaveText(`Imported ${id} Student 30`);
  await page.getByLabel('Status').selectOption({ label: 'Active' });
  await expect(table.getByRole('link').first()).toBeVisible();
});

test('a department is added, renamed and deleted', async ({ page }) => {
  await page.goto(`${STAFF}/academics/departments`);
  await page.getByRole('button', { name: 'Add department' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill(`Civil ${id}`);
  await page.getByRole('dialog').getByLabel('Code').fill(`CV${id}`);
  await save(page, /create|add|save/i);
  const row = page.getByRole('row').filter({ hasText: `CV${id}` });
  await expect(row).toContainText(`Civil ${id}`);
  await row.getByRole('button', { name: /^Edit/ }).click();
  await page.getByRole('dialog').getByLabel('Name').fill(`Civil Engineering ${id}`);
  await save(page, /save/i);
  await expect(row).toContainText(`Civil Engineering ${id}`);
  await row.getByRole('button', { name: /^Delete/ }).click();
  await save(page, /delete/i);
  await expect(row).toHaveCount(0);
});

test('a teacher is added, given a subject, and the assignment is ended', async ({ page }) => {
  const name = `Meera Teacher ${id}`;
  await page.goto(`${STAFF}/teachers`);
  await page.getByRole('button', { name: 'Add teacher' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Full name/).fill(name);
  await dialog.getByLabel(/Email/).fill(`meera${id}@educonnect.test`);
  await dialog.getByLabel(/Employee n/).fill(`E${id}`);
  await dialog.getByLabel('Department').selectOption({ index: 1 });
  await save(page, /create teacher/i);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

  // From the teacher's own page: the list on "Teaching assignments" offers only teachers who
  // have signed in at least once.
  await page.getByRole('button', { name: /^Assign/ }).click();
  await dialog.getByLabel('Division', { exact: true }).selectOption({ index: 2 });
  await dialog.getByLabel('Subject', { exact: true }).selectOption({ index: 1 });
  await save(page, 'Create assignment');
  await page.goto(`${STAFF}/assignments`);
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: /^End/ }).click();
  await save(page, /end/i);
  await expect(row).toHaveCount(0);
});

test('a guardian is linked to a student and unlinked', async ({ page }) => {
  const name = `Sunita Guardian ${id}`;
  await page.goto(`${STAFF}/students`);
  await page.getByRole('link', { name: 'Demo Student Two' }).click();
  await page.getByRole('button', { name: 'Link guardian' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('New parent').click();
  await dialog.getByLabel(/Full name/).fill(name);
  await dialog.getByLabel(/Phone/).first().fill(`96${id}11`);
  await save(page, /link guardian|add/i);
  await expect(page.getByRole('link', { name })).toBeVisible();
  await page.getByRole('button', { name: `Unlink ${name}` }).click();
  await save(page, /unlink/i);
  await expect(page.getByRole('link', { name })).toHaveCount(0);
});

test('a college setting is saved and kept', async ({ page }) => {
  await page.goto(`${STAFF}/college`);
  const days = page.getByLabel('Days ahead shown as upcoming examinations');
  const button = page.getByRole('button', { name: 'Save settings' });
  await expect(button).toBeDisabled();
  await days.fill('45');
  await button.click();
  await expect(button).toBeDisabled();
  await page.reload();
  await expect(days).toHaveValue('45');
  await days.fill('30');
  await button.click();
  await expect(button).toBeDisabled();
});

test('a login is switched off and on again', async ({ page }) => {
  await page.goto(`${STAFF}/users`);
  await search(page, 'teacher3');
  const row = page.getByRole('row').filter({ hasText: 'teacher3@educonnect.test' });
  await row.getByRole('button', { name: /Deactivate/ }).click();
  await save(page, /Deactivate/);
  await expect(row).toContainText(/Inactive|Deactivated|Disabled/);
  await row.getByRole('button', { name: 'Activate' }).click();
  await save(page, 'Activate');
  // This teacher never signed in, so the login goes back to "Invited".
  await expect(row).toContainText('Invited');
});
