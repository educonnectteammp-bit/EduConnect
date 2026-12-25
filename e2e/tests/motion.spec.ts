import { type Page, expect, test } from '@playwright/test';
import { PORTAL, STAFF, openAs } from './support';

type Motion = { name: string; end: number };

/** Notes every animation a page starts, however short, with the time it ends. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const seen = new Set<Animation>();
    const list: Motion[] = Object.assign(window, { motions: [] as Motion[] }).motions;
    const look = () => {
      for (const a of document.getAnimations()) {
        const time = a.effect!.getComputedTiming();
        if (seen.has(a) || a instanceof CSSTransition || time.iterations === Infinity) continue;
        seen.add(a);
        const name = a instanceof CSSAnimation ? a.animationName : 'page';
        if (!name.startsWith('boot')) list.push({ name, end: Number(time.endTime) });
      }
      requestAnimationFrame(look);
    };
    look();
  });
const taken = (page: Page) =>
  page.evaluate(() => (window as unknown as { motions: Motion[] }).motions.splice(0));
const settled = (page: Page) =>
  page.evaluate(async () => {
    const ends = document
      .getAnimations()
      .filter((a) => a.effect!.getComputedTiming().iterations !== Infinity);
    await Promise.all(ends.map((a) => a.finished.catch(() => null)));
  });
const figures = (page: Page) => page.locator('[data-figures] a').first();

for (const [role, home] of [
  ['student', PORTAL],
  ['parent', PORTAL],
  ['teacher', STAFF],
  ['admin', STAFF],
] as const) {
  test(`the ${role} dashboard arrives once, in order, and comes back quietly`, async ({
    browser,
  }) => {
    const { context, page } = await openAs(browser, role);
    await watch(page);
    await page.goto(`${home}/`);
    await expect(figures(page)).toBeVisible();
    await settled(page);
    const first = await taken(page);
    expect(first.filter((m) => m.name === 'rise').length).toBeGreaterThan(1);
    expect(first.filter((m) => m.name === 'land').length).toBeGreaterThan(1);
    expect(Math.max(...first.map((m) => m.end))).toBeLessThanOrEqual(650);

    // Open another page and come back twice: by then nothing on either page is new.
    await figures(page).click();
    await expect(page).not.toHaveURL(`${home}/`);
    await page.goBack();
    await expect(figures(page)).toBeVisible();
    await settled(page);
    await taken(page);
    await page.goForward();
    await expect(page).not.toHaveURL(`${home}/`);
    await page.goBack();
    await expect(page).toHaveURL(`${home}/`);
    await expect(figures(page)).toBeVisible();
    await settled(page);
    const again = await taken(page);
    expect(again.map((m) => m.name)).toContain('page');
    expect(again.filter((m) => m.name !== 'page' && m.name !== 'fade')).toEqual([]);
    await context.close();
  });
}

test('with reduced motion a dashboard only fades', async ({ browser }) => {
  const { context, page } = await openAs(browser, 'student');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await watch(page);
  await page.goto(`${PORTAL}/`);
  await expect(figures(page)).toBeVisible();
  await expect(page.getByRole('meter', { name: 'Overall attendance' })).toBeVisible();
  await settled(page);
  const all = await taken(page);
  expect(new Set(all.map((m) => m.name))).toEqual(new Set(['fade']));
  expect(Math.max(...all.map((m) => m.end))).toBeLessThanOrEqual(150);
  await context.close();
});

test('figures can be read from their first picture on, and nothing keeps running', async ({
  browser,
}) => {
  const { context, page } = await openAs(browser, 'student');
  await page.goto(`${PORTAL}/`);
  await expect(figures(page)).toBeVisible();
  // The strength an arriving figure starts with, whatever moment it is in now.
  const start = await page.evaluate(() => {
    const sheet = [...document.styleSheets].flatMap((s) => [...s.cssRules]);
    const rules = (list: CSSRule[]): CSSRule[] =>
      list.flatMap((r) =>
        'cssRules' in r && !(r instanceof CSSKeyframesRule)
          ? [r, ...rules([...(r as CSSGroupingRule).cssRules])]
          : [r],
      );
    const land = rules(sheet).find((r) => r instanceof CSSKeyframesRule && r.name === 'land');
    return Number((land as CSSKeyframesRule).findRule('0%')?.style.opacity);
  });
  expect(start).toBeGreaterThanOrEqual(0.7);
  await settled(page);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await context.close();
});
