import { expect, test, type Page } from '@playwright/test';
import { OWNER, signIn } from './helpers.js';

/**
 * 11:30 pm in Calgary on a PC whose own time zone is wrong (reviewer 2026-12-13): the screens must
 * still show and suggest Sunday 13 December. In UTC, and on this PC, it is already the 14th.
 */
test.use({ timezoneId: 'Pacific/Kiritimati' });

const LATE = '2026-12-14T05:30:00Z';

async function lateEvening(page: Page) {
  await signIn(page, OWNER);
  await page.clock.setFixedTime(LATE);
}

test('today is the shop’s day on the top bar, Tasks, Deliveries and Reports', async ({ page }) => {
  await lateEvening(page);
  await page.goto('/tasks');
  expect(await page.evaluate(() => new Date().getDate())).toBe(14); // the PC's own idea of today
  await expect(page.getByLabel('Due date')).toHaveAttribute('min', '2026-12-13');

  await page.goto('/deliveries');
  const week = page.getByRole('group', { name: 'Week' });
  await expect(week.locator('[aria-pressed="true"]')).toContainText('13');

  await page.goto('/reports');
  await expect(page.locator('.topbar__date')).toHaveText('Sunday, December 13, 2026');
  await page.getByTestId('period-today').click();
  await expect(page.getByText('Dec 13, 2026', { exact: true })).toBeVisible();
});

test('a sale of 11:30 pm is listed under its shop day on Returns and Sales', async ({ page }) => {
  // One made-up sale, so the test does not depend on what other tests sold.
  await page.route(/\/api\/invoices\?/, async (route) => {
    const body = (await (await route.fetch()).json()) as object;
    const row = {
      kind: 'INVOICE',
      id: '00000000-0000-4000-8000-000000000001',
      label: '#9001',
      at: LATE,
      customer: 'Sarah Thompson',
      total: '100.00',
      paid: '100.00',
      balance: '0.00',
      delivery: '',
      status: 'Completed',
    };
    await route.fulfill({ json: { ...body, rows: [row] } });
  });
  await lateEvening(page);
  for (const path of ['/returns', '/sales']) {
    await page.goto(path);
    if (path === '/returns') await page.getByLabel(/Find the invoice/).fill('9001');
    await expect(page.getByRole('cell', { name: '2026-12-13', exact: true }).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: '2026-12-14', exact: true })).toHaveCount(0);
  }
});
