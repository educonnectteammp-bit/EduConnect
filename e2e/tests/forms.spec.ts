import { expect, test } from '@playwright/test';
import { PORTAL, STAFF, openAs, unique } from './support';

const pdf = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'),
});

test('a form goes from the office to the student and back, with a file', async ({ browser }) => {
  const title = `Bonafide request ${unique()}`;
  const office = await openAs(browser, 'admin');
  const desk = office.page;
  await desk.goto(`${STAFF}/forms/new`);
  await desk.getByLabel('Title').fill(title);
  await desk.getByLabel('Closing date').fill('2027-03-31T17:00');
  await desk.getByRole('button', { name: 'Add question' }).click();
  await desk.getByLabel('Question', { exact: true }).fill('Why do you need it?');
  await desk.getByRole('button', { name: 'Add document' }).click();
  await desk.getByLabel('Document', { exact: true }).fill('Identity card');
  await desk.getByRole('button', { name: 'Add whole college' }).click();
  await desk.getByRole('button', { name: 'Create draft' }).click();
  await desk.getByRole('button', { name: /^Publish/ }).click();
  await desk
    .getByRole('dialog')
    .getByRole('button', { name: /publish/i })
    .click();
  await expect(desk.getByRole('heading', { level: 1 })).toContainText('Open');

  const student = await openAs(browser, 'student');
  const page = student.page;
  await page.goto(`${PORTAL}/forms`);
  await page
    .getByRole('link', { name: new RegExp(title) })
    .first()
    .click();
  // The question and the file are both required.
  await page.getByRole('button', { name: 'Send form' }).click();
  await expect(page.getByRole('button', { name: 'Send form' })).toBeVisible();
  await page.getByLabel(/Why do you need it/).fill('For a bus pass');
  await page.locator('input[type=file]').first().setInputFiles(pdf('id-card.pdf'));
  await page.getByRole('button', { name: 'Send form' }).click();
  await expect(page.getByText(/Waiting for review|Submitted/).first()).toBeVisible();

  await desk.reload();
  await desk.getByRole('link', { name: 'Open the submission of Demo Student One' }).click();
  await expect(desk.getByText('For a bus pass')).toBeVisible();
  await expect(desk.getByText(/id-card\.pdf/).first()).toBeVisible();
  await desk.getByRole('button', { name: 'Approve', exact: true }).click();
  await desk.getByRole('dialog').getByRole('button', { name: 'Approve submission' }).click();
  await expect(desk.getByRole('dialog')).toBeHidden();
  await office.context.close();

  await page.reload();
  await expect(page.getByText('Approved').first()).toBeVisible();
  await student.context.close();
});

test('a student uploads a document and the office verifies it', async ({ browser }) => {
  const title = `Leaving certificate ${unique()}`;
  const student = await openAs(browser, 'student');
  await student.page.goto(`${PORTAL}/documents`);
  await student.page.getByRole('button', { name: 'Upload document' }).first().click();
  const dialog = student.page.getByRole('dialog');
  await dialog.getByLabel('Title').fill(title);
  await dialog.locator('input[type=file]').setInputFiles(pdf('certificate.pdf'));
  await dialog.getByRole('button', { name: 'Upload document' }).click();
  await expect(dialog).toBeHidden();
  await expect(student.page.getByText(title)).toBeVisible();

  const office = await openAs(browser, 'admin');
  await office.page.goto(`${STAFF}/documents`);
  await expect(office.page.getByText(title).first()).toBeVisible();
  await office.page
    .getByRole('button', { name: /^Verify/ })
    .first()
    .click();
  await office.page.getByRole('dialog').getByRole('button', { name: 'Mark verified' }).click();
  await expect(office.page.getByRole('dialog')).toBeHidden();
  await office.context.close();

  await student.page.reload();
  await expect(student.page.getByText('Verified').first()).toBeVisible();
  await student.context.close();
});

test('an event is published and shown on the events page', async ({ browser }) => {
  const title = `Tech fest ${unique()}`;
  const office = await openAs(browser, 'admin');
  await office.page.goto(`${STAFF}/announcements/new`);
  await office.page.getByLabel('Kind').selectOption({ label: 'Event' });
  await office.page.getByLabel('Title').fill(title);
  await office.page.getByLabel('Message').fill('Projects from every department.');
  await office.page.getByLabel('Starts').fill('2027-02-10T10:00');
  await office.page.getByRole('button', { name: 'Add whole college' }).click();
  await office.page.getByRole('button', { name: 'Save draft' }).click();
  await office.page.getByRole('button', { name: 'Publish now' }).click();
  await office.page
    .getByRole('dialog')
    .getByRole('button', { name: /publish/i })
    .click();
  await expect(office.page.getByRole('dialog')).toBeHidden();
  await office.context.close();
  const family = await openAs(browser, 'parent');
  await family.page.goto(`${PORTAL}/events`);
  await family.page.getByRole('searchbox', { name: 'Search events' }).fill(title);
  await family.page.getByRole('search').getByRole('button', { name: 'Search' }).click();
  await family.page.getByRole('link', { name: title, exact: true }).click();
  await expect(family.page.getByText('Projects from every department.').first()).toBeVisible();
  await family.context.close();
});
