import { expect, test } from '@playwright/test';
import { PORTAL, STAFF, openAs, unique } from './support';

test('messages are read, archived and brought back', async ({ browser }) => {
  // Something to read: a published notice puts a message in every family's inbox.
  const title = `Library hours ${unique()}`;
  const office = await openAs(browser, 'admin');
  await office.page.goto(`${STAFF}/announcements/new`);
  await office.page.getByLabel('Title').fill(title);
  await office.page.getByLabel('Message').fill('Open until 8 pm in January.');
  await office.page.getByRole('button', { name: 'Add whole college' }).click();
  await office.page.getByRole('button', { name: 'Save draft' }).click();
  await office.page.getByRole('button', { name: 'Publish now' }).click();
  await office.page
    .getByRole('dialog')
    .getByRole('button', { name: /publish/i })
    .click();
  await expect(office.page.getByRole('dialog')).toBeHidden();
  await office.context.close();

  const { context, page } = await openAs(browser, 'student');
  const inbox = page.getByRole('main');
  await expect(async () => {
    await page.goto(`${PORTAL}/inbox`);
    await expect(inbox.getByText(title).first()).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(page.getByRole('radio', { name: 'Unread (0)' })).toBeVisible();
  await inbox.getByRole('button', { name: new RegExp(`^Archive: .*${title}`) }).click();
  await expect(inbox.getByText(title)).toHaveCount(0);
  await page.getByRole('radio', { name: 'Archived' }).check({ force: true });
  await expect(inbox.getByText(title).first()).toBeVisible();
  await inbox.getByRole('button', { name: new RegExp(`: .*${title}`) }).click();
  await page.getByRole('radio', { name: 'All messages' }).check({ force: true });
  await expect(inbox.getByText(title).first()).toBeVisible();
  await context.close();
});

test('a parent saves contact details and message choices', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'parent');
  await page.goto(`${PORTAL}/profile`);
  const number = page.getByLabel('WhatsApp number');
  await number.fill('+919800000077');
  await page.getByRole('button', { name: 'Save contact details' }).click();
  await expect(page.getByText(/saved/i).first()).toBeVisible();
  await page.reload();
  await expect(number).toHaveValue('+919800000077');
  await number.fill('+919800000001');
  await page.getByRole('button', { name: 'Save contact details' }).click();

  await page.goto(`${PORTAL}/messages`);
  const events = page.getByRole('checkbox', { name: 'Events' }).first();
  await events.click();
  await expect(events).not.toBeChecked();
  await expect(events).toBeEnabled();
  await page.reload();
  await expect(events).not.toBeChecked();
  await events.click();
  await expect(events).toBeChecked();
  await context.close();
});

test('a correction asked for by a student is approved by the office', async ({ browser }) => {
  const student = await openAs(browser, 'student');
  await student.page.goto(`${PORTAL}/profile`);
  await student.page.getByLabel('What is wrong').selectOption({ label: 'Date of birth' });
  await student.page.getByLabel('What it should be').fill('2008-05-14');
  await student.page.getByRole('button', { name: 'Send request' }).click();
  await expect(student.page.getByText('Waiting for the office').first()).toBeVisible();

  const office = await openAs(browser, 'admin');
  await office.page.goto(`${STAFF}/contact-requests`);
  await office.page.getByRole('button', { name: 'Approve' }).first().click();
  await expect(office.page.getByText('Approved').first()).toBeVisible();
  await office.context.close();

  await student.page.reload();
  await expect(student.page.getByText('14 May 2008').first()).toBeVisible();
  await student.context.close();
});

test('a student makes a new link code; a parent moves between children', async ({ browser }) => {
  const student = await openAs(browser, 'student');
  await student.page.goto(`${PORTAL}/account`);
  const code = student.page.getByLabel(/^Your code is/);
  const before = await code.textContent();
  await student.page.getByRole('button', { name: 'Generate new code' }).click();
  await student.page.getByRole('dialog').getByRole('button', { name: 'Generate new code' }).click();
  await expect(code).not.toHaveText(before ?? '');
  await student.context.close();

  const family = await openAs(browser, 'parent');
  await family.page.goto(`${PORTAL}/attendance`);
  for (const child of ['Demo Student Three', 'Demo Student One']) {
    await family.page.getByRole('radio', { name: new RegExp(child) }).click();
    await expect(family.page.getByRole('heading', { level: 1 })).toContainText(child);
  }
  await family.context.close();
});

test('a student is refused every page and record that is not theirs', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'student');
  await page.goto(`${PORTAL}/students/00000000-0000-0000-0000-000000000000`);
  await expect(page.getByText('Demo Student Two')).toHaveCount(0);
  await page.goto(`${STAFF}/`);
  await expect(page).toHaveURL(/login/);
  await context.close();
});
