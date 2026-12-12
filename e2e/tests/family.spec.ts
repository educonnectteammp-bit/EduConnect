import { type Browser, expect, test } from '@playwright/test';
import { PORTAL, STAFF, type Who, stateFile, unique } from './support';

async function as(browser: Browser, who: Who) {
  const context = await browser.newContext({ storageState: stateFile(who) });
  return { context, page: await context.newPage() };
}

test('a parent sees only their own children, with fees and attendance', async ({ browser }) => {
  const { context, page } = await as(browser, 'parent');
  await page.goto(`${PORTAL}/`);
  await expect(page.getByText('Demo Student One').first()).toBeVisible();
  await expect(page.getByText('Demo Student Two')).toHaveCount(0);
  await page.goto(`${PORTAL}/fees`);
  await expect(page.getByText(/balance|pending|due/i).first()).toBeVisible();
  await page.goto(`${PORTAL}/attendance`);
  await expect(page.getByText(/%/).first()).toBeVisible();
  await context.close();
});

test('a published announcement reaches the portal', async ({ browser }) => {
  const title = `Sports day ${unique()}`;
  const office = await as(browser, 'admin');
  await office.page.goto(`${STAFF}/announcements/new`);
  await office.page.getByLabel('Title').fill(title);
  await office.page.getByLabel('Message').fill('Report to the ground at 9 am.');
  await office.page.getByLabel('Group type').selectOption('institution');
  await office.page.getByRole('button', { name: 'Add whole college' }).click();
  await office.page.getByRole('checkbox', { name: /parents/i }).check();
  await office.page.getByRole('checkbox', { name: /students/i }).check();
  await office.page.getByRole('button', { name: 'Save draft' }).click();
  await office.page.getByRole('button', { name: 'Publish now' }).click();
  await office.page
    .getByRole('dialog')
    .getByRole('button', { name: /publish/i })
    .click();
  await expect(office.page.getByText(/published/i).first()).toBeVisible();
  await office.context.close();

  for (const who of ['parent', 'student'] as const) {
    const family = await as(browser, who);
    await family.page.goto(`${PORTAL}/notices`);
    await expect(family.page.getByText(title).first()).toBeVisible();
    await family.context.close();
  }
});

test('a parent asks a question, the office replies, the parent reads it', async ({ browser }) => {
  const subject = `Receipt ${unique()}`;
  const parent = await as(browser, 'parent');
  await parent.page.goto(`${PORTAL}/queries/new`);
  await parent.page.getByLabel('Topic').selectOption({ index: 1 });
  await parent.page.getByLabel('Subject').fill(subject);
  await parent.page.getByLabel('Your question').fill('Please send the fee receipt.');
  await parent.page.getByRole('button', { name: 'Send question' }).click();
  await expect(parent.page.getByText(subject).first()).toBeVisible();

  const office = await as(browser, 'admin');
  await office.page.goto(`${STAFF}/queries`);
  await office.page.getByRole('link', { name: subject }).click();
  await office.page.getByLabel('Reply to the sender').fill('The receipt is in your email.');
  await office.page.getByRole('button', { name: 'Send reply' }).click();
  await expect(office.page.getByText('The receipt is in your email.').first()).toBeVisible();
  await office.context.close();

  await parent.page.goto(`${PORTAL}/queries`);
  await parent.page.getByRole('link', { name: subject }).click();
  await expect(parent.page.getByText('The receipt is in your email.')).toBeVisible();
  await parent.context.close();
});

test('a student sees their open forms and results page', async ({ browser }) => {
  const { context, page } = await as(browser, 'student');
  await page.goto(`${PORTAL}/forms`);
  await expect(page.getByText(/scholarship/i).first()).toBeVisible();
  await page.goto(`${PORTAL}/results`);
  await expect(page.getByRole('heading').first()).toBeVisible();
  await context.close();
});
