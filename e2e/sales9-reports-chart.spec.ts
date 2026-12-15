import { expect, test, type Page } from '@playwright/test';
import { OWNER, signIn } from './helpers.js';

/**
 * The "Sales by day" chart (2026-12-13) at 1280 and 1024 px, for Today, This week, This month and
 * 6 months. The sample shop has only a few sales, so the days' figures are made up here (about 1 in
 * 5 days without sales); the real report's answer gives the rest of the page.
 */
const id = (page: Page, testId: string) => page.getByTestId(testId);
const figures = (day: string, alwaysSales: boolean) => {
  const n = ([...day].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 9973, 7) * 3557) % 9973;
  return n % 5 === 0 && !alwaysSales
    ? { sales: '0.00', invoices: 0 }
    : { sales: (400 + (n % 5600) + 0.45).toFixed(2), invoices: 1 + (n % 8) };
};
interface Report {
  totals: { sales: string };
  previous: { sales: string; changePct: string | null };
  days: { day: string; sales: string; invoices: number }[];
}
async function busyShop(page: Page) {
  await page.route('**/api/reports/sales?*', async (route) => {
    const r = (await (await route.fetch()).json()) as Report;
    r.days = r.days.map((d) => ({ ...d, ...figures(d.day, r.days.length === 1) }));
    const total = r.days.reduce((t, d) => t + Math.round(Number(d.sales) * 100), 0) / 100;
    r.totals.sales = total.toFixed(2);
    r.previous = { ...r.previous, sales: (total / 1.12).toFixed(2), changePct: '12' };
    await route.fulfill({ json: r });
  });
}
const snap = async (page: Page, name: string) => {
  if (process.env.SCREENSHOT_DIR)
    await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png` });
};
/** No two axis labels touch, none is cut off by the card, and bars keep 2 px between them. */
async function checkLayout(page: Page) {
  const chart = id(page, 'sales-chart');
  await expect(id(page, 'chart-label').first()).toBeVisible();
  const boxes = (testId: string | RegExp) =>
    chart.getByTestId(testId).evaluateAll((els) =>
      els.map((e) => {
        const b = (e.querySelector('.chart__bar') ?? e).getBoundingClientRect();
        return { left: b.left, right: b.right };
      }),
    );
  const card = (await chart.locator('xpath=ancestor::section[1]').boundingBox())!;
  const labels = await boxes('chart-label');
  labels.forEach((b, k) => {
    if (k > 0) expect(b.left).toBeGreaterThan(labels[k - 1]!.right);
    expect(b.left).toBeGreaterThanOrEqual(card.x);
    expect(b.right).toBeLessThanOrEqual(card.x + card.width);
  });
  const bars = await boxes(/^bar-/);
  bars.forEach((b, k) => {
    if (k > 0) expect(b.left - bars[k - 1]!.right).toBeGreaterThanOrEqual(1.99);
  });
  // No amounts on the bars: only the axis has "$".
  expect(await chart.locator('.chart__plot').innerText()).not.toContain('$');
  // The page itself never scrolls sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
}
const labelTexts = (page: Page) => id(page, 'chart-label').allInnerTexts();

for (const width of [1280, 1024])
  test(`Today, This week, This month, 6 months at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 });
    await busyShop(page);
    await signIn(page, OWNER);
    await page.goto('/reports');
    const title = (name: string) =>
      expect(page.getByRole('heading', { name, exact: true })).toBeVisible();

    await id(page, 'period-today').click();
    await expect.poll(() => labelTexts(page)).toHaveLength(1);
    expect((await labelTexts(page))[0]).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
    await checkLayout(page);
    await snap(page, `chart-today-${width}`);
    // The date boxes are only for "Custom dates".
    await expect(id(page, 'period-from')).toHaveCount(0);

    await id(page, 'period-week').click();
    await expect(page.locator('[data-testid^="slot-"]')).toHaveCount(7);
    expect((await labelTexts(page))[0]).toMatch(/^Mon \d{1,2}$/);
    await checkLayout(page);
    await snap(page, `chart-week-${width}`);

    await id(page, 'period-month').click();
    await expect
      .poll(() => page.locator('[data-testid^="slot-"]').count())
      .toBeGreaterThanOrEqual(28);
    expect((await labelTexts(page)).join(' ')).toMatch(/^1 5 10 15 20 25 (28|29|30|31)$/);
    await title('Sales by day');
    await checkLayout(page);
    await page.locator('[data-testid^="bar-"]').nth(9).hover();
    await expect(id(page, 'chart-tooltip')).toHaveText(
      /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+ · \$[\d,]+\.\d\d · \d+ sales?$/,
    );
    await snap(page, `chart-month-${width}`);

    await id(page, 'period-custom').click();
    const from = id(page, 'period-from');
    const to = id(page, 'period-to');
    await from.fill('2026-06-01');
    await to.fill('2026-11-30');
    await title('Sales by month');
    await expect.poll(() => labelTexts(page)).toEqual(['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov']);
    await checkLayout(page);
    // "Custom dates", both boxes and "to" on one line.
    const tops = await Promise.all(
      [id(page, 'period-custom'), from, to].map(async (x) => {
        const b = (await x.boundingBox())!;
        return b.y + b.height / 2;
      }),
    );
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
    await snap(page, `chart-6months-${width}`);

    // 60 days: one bar per week.
    await from.fill('2026-10-02');
    await title('Sales by week');
    expect((await labelTexts(page))[0]).toBe('Oct 2');
    await checkLayout(page);
    await snap(page, `chart-60days-${width}`);

    await id(page, 'period-week').click();
    await expect(id(page, 'period-from')).toHaveCount(0);
  });

test('very narrow: labels still do not touch', async ({ page }) => {
  await busyShop(page);
  await signIn(page, OWNER);
  await page.goto('/reports');
  await id(page, 'period-week').click();
  await expect(page.locator('[data-testid^="slot-"]')).toHaveCount(7);
  for (const width of [900, 700, 520]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(200);
    const labels = await id(page, 'chart-label').evaluateAll((els) =>
      els.map((e) => e.getBoundingClientRect()).map((b) => ({ left: b.left, right: b.right })),
    );
    expect(labels.length).toBeGreaterThan(0);
    labels.forEach((b, k) => {
      if (k > 0) expect(b.left).toBeGreaterThan(labels[k - 1]!.right);
    });
  }
});

test('keyboard: Tab and ← / → show the amount, Esc hides it; zero days have no bar', async ({
  page,
}) => {
  await busyShop(page);
  await signIn(page, OWNER);
  await page.goto('/reports');
  await id(page, 'period-month').click();
  await expect
    .poll(() => page.locator('[data-testid^="slot-"]').count())
    .toBeGreaterThanOrEqual(28);
  const bars = page.locator('[data-testid^="bar-"]');
  expect(await bars.count()).toBeLessThan(await page.locator('[data-testid^="slot-"]').count());
  const tip = id(page, 'chart-tooltip');
  await bars.first().focus();
  await expect(tip).toHaveText((await bars.first().getAttribute('aria-label'))!);
  await page.keyboard.press('Tab');
  await expect(bars.nth(1)).toBeFocused();
  await expect(tip).toHaveText((await bars.nth(1).getAttribute('aria-label'))!);
  await page.keyboard.press('ArrowRight');
  await expect(tip).toHaveText((await bars.nth(2).getAttribute('aria-label'))!);
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
});

test.describe('touch', () => {
  test.use({ hasTouch: true });
  test('a tap shows the amount, a tap elsewhere hides it', async ({ page }) => {
    await busyShop(page);
    await signIn(page, OWNER);
    await page.goto('/reports');
    const bar = page.locator('[data-testid^="bar-"]').first();
    await bar.tap();
    await expect(id(page, 'chart-tooltip')).toHaveText((await bar.getAttribute('aria-label'))!);
    await page.getByRole('heading', { name: 'Payment methods' }).tap();
    await expect(id(page, 'chart-tooltip')).toHaveCount(0);
  });
});
