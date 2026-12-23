import { expect, test } from '@playwright/test';
import { PORTAL, STAFF, openAs, unique } from './support';

test('marks go from the teacher to the office to the family', async ({ browser }) => {
  const teacher = await openAs(browser, 'teacher');
  const page = teacher.page;
  await page.goto(`${STAFF}/marks`);
  await page
    .getByRole('row', { name: /Unit Test 1.*DSU/ })
    .first()
    .getByRole('link')
    .click();
  await page.getByLabel('Internal marks for Demo Student One').fill('25');
  await page.getByRole('button', { name: 'Save 1 student' }).click();
  // 25 of 20 is refused.
  await expect(page.getByText(/20/).first()).toBeVisible();
  await expect(page.getByText('Not submitted').first()).toBeVisible();
  await page.getByLabel('Internal marks for Demo Student One').fill('17');
  await page.getByLabel('Internal marks for Demo Student Two').fill('6');
  await page.getByRole('button', { name: 'Save 2 students' }).click();
  await expect(page.getByRole('button', { name: 'Save marks' })).toBeDisabled();
  await page.getByRole('button', { name: 'Submit marks' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /submit/i })
    .click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText(/^Submitted/).first()).toBeVisible();
  await teacher.context.close();

  // Not published yet: the family sees no marks.
  const family = await openAs(browser, 'parent');
  await family.page.goto(`${PORTAL}/results`);
  await expect(family.page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(family.page.getByText('85%')).toHaveCount(0);

  const office = await openAs(browser, 'admin');
  await office.page.goto(`${STAFF}/marks`);
  // The other division's sheet has one student.
  await office.page
    .getByRole('row', { name: /Unit Test 1.*Not submitted/ })
    .first()
    .getByRole('link')
    .click();
  await office.page.getByLabel('Internal marks for Demo Student Three').fill('14');
  await office.page.getByRole('button', { name: 'Save 1 student' }).click();
  await expect(office.page.getByRole('button', { name: 'Save marks' })).toBeDisabled();
  await office.page.getByRole('button', { name: 'Submit marks' }).click();
  await office.page
    .getByRole('dialog')
    .getByRole('button', { name: /submit/i })
    .click();
  await expect(office.page.getByRole('dialog')).toBeHidden();

  await office.page.goto(`${STAFF}/exams`);
  await office.page.getByRole('link', { name: 'Unit Test 1' }).click();
  await office.page.getByRole('link', { name: 'Results', exact: true }).click();
  await office.page.getByRole('button', { name: /Publish/ }).click();
  await office.page
    .getByRole('dialog')
    .getByRole('button', { name: /publish/i })
    .click();
  await expect(office.page.getByRole('dialog')).toBeHidden();
  await expect(office.page.getByText('Results published').first()).toBeVisible();
  await office.context.close();

  await family.page.goto(`${PORTAL}/results`);
  await family.page
    .getByRole('link', { name: /Demo Student One/ })
    .first()
    .click();
  await family.page
    .getByRole('link', { name: /Unit Test 1/ })
    .first()
    .click();
  await expect(family.page.getByText('85%').first()).toBeVisible();
  await expect(family.page.getByText('17 / 20').first()).toBeVisible();
  await family.context.close();

  const student = await openAs(browser, 'student');
  await student.page.goto(`${PORTAL}/`);
  await expect(student.page.getByText('85%').first()).toBeVisible();
  await student.context.close();
});

test('the office creates an examination with a paper', async ({ browser }) => {
  const name = `Class Test ${unique()}`;
  const { context, page } = await openAs(browser, 'admin');
  await page.goto(`${STAFF}/exams`);
  await page.getByRole('button', { name: 'Create examination' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Semester').selectOption({ index: 1 });
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByLabel('Examination type').selectOption({ index: 1 });
  await dialog.getByLabel('First day').fill('2027-02-01');
  await dialog.getByLabel('Last day').fill('2027-02-03');
  await dialog.getByRole('button', { name: 'Create examination' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await page.getByRole('button', { name: 'Add all semester subjects' }).click();
  await expect(page.getByRole('table', { name: 'Papers' }).getByRole('row').nth(1)).toBeVisible();
  await context.close();
});
