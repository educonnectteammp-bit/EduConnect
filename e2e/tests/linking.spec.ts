import { expect, test } from '@playwright/test';
import {
  PORTAL,
  STAFF,
  lastLink,
  openAs,
  openSignUps,
  openSignedOut,
  signUpStudent,
  unique,
} from './support';

test('a new student is approved, chooses a class, and the office accepts it', async ({
  browser,
}) => {
  const id = unique();
  const name = `Class Chooser ${id}`;
  const email = `chooser${id}@educonnect.test`;
  await openSignUps(browser);
  const student = await openSignedOut(browser);
  const page = student.page;
  await signUpStudent(page, name, email, `94${id}04`);
  await page.goto(`${PORTAL}/account`);
  await page.getByRole('button', { name: 'Verify Email' }).click();
  await page.goto(await lastLink(email));
  await expect(page.getByText('Verified', { exact: true }).first()).toBeVisible();

  // No student record matches, so approving creates one.
  const office = await openAs(browser, 'admin');
  const desk = office.page;
  const dialog = desk.getByRole('dialog');
  await desk.goto(`${STAFF}/signups`);
  const request = desk.getByRole('listitem').filter({ hasText: email });
  await request.getByRole('button', { name: 'Approve' }).click();
  await dialog.getByLabel('Course').selectOption({ index: 1 });
  await dialog.getByLabel('Admission number').fill(`CH${id}`);
  await dialog.getByRole('button', { name: 'Approve' }).click();
  await expect(dialog).toBeHidden();

  await page.goto(`${PORTAL}/account`);
  await page.getByLabel('Semester').selectOption({ index: 1 });
  await page.getByLabel('Division').selectOption({ index: 1 });
  await page.getByLabel('Roll number').fill('77');
  await page.getByRole('button', { name: 'Send to the college' }).click();
  await expect(page.getByRole('button', { name: 'Send to the college' })).toHaveCount(0);

  await desk.goto(`${STAFF}/class-requests`);
  const row = desk.getByRole('listitem').filter({ hasText: name });
  await expect(row).toContainText('roll number 77');
  await row.getByRole('button', { name: 'Check and accept' }).click();
  await dialog.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);
  await office.context.close();

  await page.goto(`${PORTAL}/profile`);
  await expect(page.getByText(/roll 77/).first()).toBeVisible();
  await student.context.close();
});

test('a student asks to remove a guardian; the office keeps the link', async ({ browser }) => {
  const student = await openAs(browser, 'student');
  const page = student.page;
  await page.goto(`${PORTAL}/account`);
  await page.getByRole('button', { name: 'Ask to remove' }).first().click();
  // A reason is needed.
  await page.getByRole('dialog').getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('dialog').getByText('Tell the college why.')).toBeVisible();
  await page.getByLabel('Why should they be removed?').fill('Wrong person');
  await page.getByRole('dialog').getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Removal asked')).toBeVisible();

  const office = await openAs(browser, 'admin');
  await office.page.goto(`${STAFF}/signups`);
  await office.page.getByRole('tab', { name: /Guardian removals/ }).click();
  const row = office.page.getByRole('listitem').filter({ hasText: 'Wrong person' });
  await row.getByRole('button', { name: /Keep/ }).click();
  await office.page.getByRole('dialog').getByRole('button', { name: 'Keep the link' }).click();
  await expect(row).toHaveCount(0);
  await office.context.close();

  await page.reload();
  await expect(page.getByText(/Not removed/)).toBeVisible();
  await expect(page.getByText('Removal asked')).toHaveCount(0);
  await student.context.close();
});
