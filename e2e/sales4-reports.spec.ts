import { expect, test, type Page } from '@playwright/test';
import { AYESHA, OWNER, signIn, signOut } from './helpers.js';

/**
 * Phase 09 — the owner's checklist: expenses, reports, dashboards and tasks, clicked through as a
 * person would. The browser tests' database is first reset to exactly what "pnpm db:seed" loads
 * (the sample sales are dated relative to today, the three sample expenses are today: $391.00,
 * GST $18.62, net $372.38). Because the dates move with the calendar, this test checks the rules
 * that always hold (calculations.md §17): the days add up to the week, net profit = gross profit −
 * expenses, net GST = collected − refunded − paid, and the $27.35 expense lowers net profit by
 * exactly $26.05.
 */
test.setTimeout(180_000);

test.beforeAll(async ({ request }) => {
  const r = await request.post('http://127.0.0.1:3199/database/reset-sample');
  expect(r.ok()).toBe(true);
});

const id = (page: Page, testId: string) => page.getByTestId(testId);

/** Clicks a period and waits for its own figures: two periods can share an amount (expenses). */
async function choosePeriod(page: Page, name: 'today' | 'week' | 'month') {
  await id(page, `period-${name}`).click();
  await expect(id(page, `period-${name}`)).toHaveAttribute('aria-pressed', 'true');
  await expect(id(page, 'report')).toHaveAttribute('aria-busy', 'false');
}

/** "$1,234.56" / "-$12.00" / "−$12.00" → cents, so the sums are exact. */
async function cents(page: Page, testId: string): Promise<number> {
  const text = (await id(page, testId).innerText()).trim();
  const negative = /^[-−]/.test(text) || /^\(.*\)$/.test(text);
  const digits = text.replace(/[^0-9.]/g, '');
  const [whole, frac = ''] = digits.split('.');
  const value = Number(whole) * 100 + Number(frac.padEnd(2, '0').slice(0, 2));
  return negative ? -value : value;
}

test('09 checklist: $27.35 expense, net profit, weekly totals, GST, dashboards, tasks, Cashier', async ({
  page,
}) => {
  await signIn(page, OWNER);

  // 1. Profit report for today: the three sample expenses, net of GST = $372.38.
  await page.goto('/reports/profit');
  await choosePeriod(page, 'today');
  await expect(id(page, 'profit-expenses')).toHaveText('$372.38');
  const netBefore = await cents(page, 'profit-net');
  expect(netBefore).toBe((await cents(page, 'profit-gross')) - 37_238);

  // 2. Add a $27.35 store purchase: GST 1.30 is worked out (5/105), net 26.05.
  await page.goto('/expenses');
  await id(page, 'expense-add').click();
  await expect(id(page, 'expense-category').locator('option:checked')).toHaveText('Store purchase');
  await id(page, 'expense-amount').fill('27.35');
  await expect(id(page, 'expense-gst')).toHaveValue('1.30');
  await expect(id(page, 'expense-net')).toContainText('$26.05');
  await id(page, 'expense-note').fill('Light bulbs for the showroom');
  await id(page, 'expense-save').click();
  const row = page
    .getByRole('table', { name: 'Expenses' })
    .getByRole('row')
    .filter({ hasText: 'Light bulbs for the showroom' });
  await expect(row).toContainText('$27.35');
  await expect(row).toContainText('Store purchase');

  // 3. Net profit for today went down by exactly 26.05; expenses are now 398.43.
  await page.goto('/reports/profit');
  await choosePeriod(page, 'today');
  await expect(id(page, 'profit-expenses')).toHaveText('$398.43');
  expect(await cents(page, 'profit-net')).toBe(netBefore - 2_605);

  // 4. Sales report, this week: the days add up to the week's total.
  await page.goto('/reports/sales');
  await choosePeriod(page, 'week');
  const days = page.getByTestId('daily-table').locator('[data-testid^="day-sales-"]');
  await expect(days).toHaveCount(7);
  let sum = 0;
  for (const testId of await days.evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-testid')!),
  ))
    sum += await cents(page, testId);
  expect(sum).toBe(await cents(page, 'week-sales'));
  expect(await cents(page, 'week-sales')).toBe(await cents(page, 'sales-total'));

  // 5. Profit for the same week: net = gross − expenses.
  await page.goto('/reports/profit');
  await choosePeriod(page, 'week');
  expect(await cents(page, 'profit-net')).toBe(
    (await cents(page, 'profit-gross')) - (await cents(page, 'profit-expenses')),
  );

  // 6. GST this month: net = collected − refunded − paid (refunded and paid shown as minus).
  await page.goto('/reports/gst');
  await choosePeriod(page, 'month');
  const collected = await cents(page, 'gst-collected');
  const refunded = Math.abs(await cents(page, 'gst-refunded'));
  const paid = Math.abs(await cents(page, 'gst-paid'));
  expect(await cents(page, 'gst-net')).toBe(collected - refunded - paid);

  // 7. Owner dashboard: the sample discount approval / damaged items show under "Needs your attention".
  await page.goto('/owner');
  await expect(id(page, 'owner-net')).toBeVisible();
  await expect(id(page, 'owner-attention')).toBeVisible();

  // 8. The Cashier: her task is on her dashboard; she marks it done.
  await signOut(page);
  await signIn(page, AYESHA);
  const task = id(page, 'dash-tasks').getByRole('link', {
    name: 'Call Sarah Thompson to confirm Tuesday delivery',
  });
  await expect(task).toBeVisible();
  await task.click();
  await expect(id(page, 'task-status')).toHaveText('Open');
  await id(page, 'task-done').click();
  await expect(id(page, 'task-status')).toHaveText('Done');

  // 9. The Cashier cannot open the profit report — the page refuses and so does the API.
  await page.goto('/reports/profit');
  await expect(page.getByText('Access refused')).toBeVisible();
  const api = await page.request.get('/api/reports/profit');
  expect(api.status()).toBe(403);
  // …but she sees her own sales.
  await page.goto('/reports/sales');
  await expect(id(page, 'sales-total')).toBeVisible();
  await expect(id(page, 'sales-gross')).toHaveCount(0);
});
