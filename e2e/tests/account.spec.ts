import { type Page, expect, test } from '@playwright/test';
import {
  PASSWORD,
  PORTAL,
  STAFF,
  lastCode,
  lastLink,
  openAs,
  openSignedOut,
  signIn,
  unique,
} from './support';

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme ?? '');

/** Fills the "Create account" form; the portal and the staff app share it. */
async function fillSignUp(page: Page, name: string, email: string, phone: string) {
  // Only one college has opened sign-up, so there is nothing to choose.
  await expect(page.getByText('College: EduConnect Demo Polytechnic')).toBeVisible();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Mobile number').fill(phone);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
}

test.describe.serial('creating an account', () => {
  const id = unique();
  const student = { name: 'Sign Up Student', email: `new.student${id}@educonnect.test` };
  const parent = { name: 'Sign Up Parent', email: `new.parent${id}@educonnect.test` };

  test('the office opens sign-up', async ({ browser }) => {
    const { context, page } = await openAs(browser, 'admin');
    await page.goto(`${STAFF}/signups`);
    const box = page.getByLabel('Let people create accounts');
    await expect(box).toBeVisible();
    if (!(await box.isChecked())) {
      await box.click();
      await expect(page.getByText('New accounts are turned on.')).toBeVisible();
    }
    await page.reload();
    await expect(box).toBeChecked();
    await context.close();
  });

  test('a student signs up, is logged in at once, and waits for the college', async ({
    browser,
  }) => {
    const { context, page } = await openSignedOut(browser);
    await page.goto(`${PORTAL}/signup?role=student`);
    // Nothing is sent while required fields are empty.
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/signup/);
    await fillSignUp(page, student.name, student.email, `98${id}01`);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('Account Created Successfully!')).toBeVisible();
    await expect(page.getByText('Waiting for College Approval').first()).toBeVisible();

    // Email verification is optional: ask for the link, open it, see the new state.
    await page.goto(`${PORTAL}/account`);
    await page
      .getByRole('button', { name: /verify|send/i })
      .first()
      .click();
    await page.goto(await lastLink(student.email));
    await expect(page.getByRole('status').getByText('Verified', { exact: true })).toBeVisible();
    await page.goto(`${PORTAL}/account`);
    await expect(page.getByText(/Verified on/)).toBeVisible();
    await context.close();
  });

  test('a parent signs up with a child and sees nothing until the college approves', async ({
    browser,
  }) => {
    const family = await openSignedOut(browser);
    const page = family.page;
    await page.goto(`${PORTAL}/signup?role=parent`);
    await fillSignUp(page, parent.name, parent.email, `97${id}02`);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Admission number').fill('2501002');
    await page.getByLabel("You are the child's").selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('Waiting for College Approval').first()).toBeVisible();
    await expect(page.getByText('Demo Student Two')).toHaveCount(0);

    const office = await openAs(browser, 'admin');
    await office.page.goto(`${STAFF}/signups`);
    const row = office.page.getByRole('listitem').filter({ hasText: parent.email });
    await row.getByRole('button', { name: 'Approve' }).click();
    const dialog = office.page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Approve' }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0);

    // The account is approved, the link is not: still no student data.
    await page.goto(`${PORTAL}/`);
    await expect(page.getByText('Waiting for College Approval')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Demo Student Two')).toHaveCount(0);

    await office.page.getByRole('tab', { name: /Parent links/ }).click();
    const link = office.page.getByRole('listitem').filter({ hasText: parent.name });
    await link.getByRole('button', { name: 'Approve' }).click();
    await office.page
      .getByRole('dialog')
      .getByRole('button', { name: /approve/i })
      .click();
    await expect(link).toHaveCount(0);
    await office.context.close();

    await page.goto(`${PORTAL}/`);
    await expect(page.getByText('Demo Student Two').first()).toBeVisible();
    await page.goto(`${PORTAL}/attendance`);
    await expect(page.getByText(/%/).first()).toBeVisible();
    await family.context.close();
  });

  test('a forgotten password is replaced with the emailed code', async ({ browser }) => {
    const { context, page } = await openSignedOut(browser);
    const next = `New-${PASSWORD}`;
    await page.goto(`${PORTAL}/login?role=student`);
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await page.getByLabel('Email or mobile number').fill(student.email);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('Digit 1 of 6').click();
    await page.keyboard.type(await lastCode(student.email));
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('New password', { exact: true }).fill(next);
    await page.getByLabel('Confirm new password').fill(next);
    await page.getByRole('button', { name: 'Save new password' }).click();
    await expect(page.getByText('Password updated')).toBeVisible();

    await page.goto(`${PORTAL}/login?role=student`);
    await page.getByLabel('Email or mobile number').fill(student.email);
    await page.getByLabel('Password', { exact: true }).fill(next);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page).not.toHaveURL(/login/);
    await context.close();
  });
});

for (const who of ['parent', 'teacher'] as const) {
  test(`${who}: the theme is kept, and signing out ends the session`, async ({ browser }) => {
    const { context, page } = await openSignedOut(browser);
    await signIn(page, who);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const menu = page.getByRole('button', { name: /^Account menu for/ });
    await menu.click();
    await page.getByRole('radio', { name: 'Dark' }).check({ force: true });
    expect(await theme(page)).toBe('dark');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await theme(page)).toBe('dark');
    await menu.click();
    await page.getByRole('radio', { name: 'Light' }).check({ force: true });
    expect(await theme(page)).toBe('light');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto(new URL('/account', page.url()).href);
    await expect(page).toHaveURL(/\/login/);
    await context.close();
  });
}
