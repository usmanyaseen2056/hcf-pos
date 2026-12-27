import { expect, test } from '@playwright/test';
import { AYESHA, signIn } from './helpers.js';

/**
 * Compact cart rows (client 2026-12-27, compared with OneClick's 14 rows): one ~36px line per item
 * (Description · Qty · Price · Amount · ✕); only the selected line grows. With no page scroll, at
 * least 12 lines are fully visible at 1366 × 768 and 18 at 1920 × 1080, and the totals and the
 * Estimate / Confirm buttons stay pinned at the bottom.
 */
const SIZES = [
  { width: 1366, height: 768, lines: 12 },
  { width: 1920, height: 1080, lines: 18 },
] as const;

test('compact cart: many lines visible without scrolling the page', async ({ page }, testInfo) => {
  await signIn(page, AYESHA);
  const catalog = (await (await page.request.get('/api/sales/catalog')).json()) as {
    kind: string;
    skuId?: string;
    available?: number;
  }[];
  const skus = catalog
    .filter((t) => t.kind === 'ITEM' && (t.available ?? 0) > 0)
    .map((t) => t.skuId!);
  expect(skus.length).toBeGreaterThan(3);
  // 20 separate lines (the same product may come back as its own line).
  const lines = Array.from({ length: 20 }, (_, k) => ({
    kind: 'ITEM',
    skuId: skus[k % skus.length],
    quantity: 1,
    discount: null,
    fulfilment: 'PICKUP',
  }));
  await page.goto('/pos');
  await page.evaluate((cartLines) => {
    sessionStorage.setItem(
      'hcf-cart',
      JSON.stringify({
        cart: { customerId: null, lines: cartLines, billDiscount: null, deliveryCharge: '0' },
        customer: null,
        delivery: null,
      }),
    );
  }, lines);

  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto('/pos');
    const rows = page.locator('.cart-row');
    await expect(rows).toHaveCount(20);
    await expect(page.getByTestId('sale-total')).toBeVisible();
    const m = await page.evaluate(() => {
      const body = document.querySelector('.cart__body')!.getBoundingClientRect();
      const all = [...document.querySelectorAll('.cart-row')].map((r) => r.getBoundingClientRect());
      const content = document.querySelector('.content')!;
      return {
        visible: all.filter((r) => r.top >= body.top - 1 && r.bottom <= body.bottom + 1).length,
        heights: all.map((r) => Math.round(r.height)),
        pageScroll: content.scrollHeight - content.clientHeight,
      };
    });
    const label = `${size.width}×${size.height}`;
    expect(m.pageScroll, `${label}: the page itself does not scroll`).toBeLessThan(5);
    expect(m.visible, `${label}: lines fully visible`).toBeGreaterThanOrEqual(size.lines);
    for (const h of m.heights) expect(h, `${label}: one-line rows`).toBeLessThanOrEqual(38);
    for (const el of [
      page.getByTestId('sale-total'),
      page.getByRole('button', { name: 'Confirm & take payment' }),
      page.getByRole('button', { name: 'Estimate', exact: true }),
    ])
      await expect(el).toBeInViewport();
    await testInfo.attach(`cart-${label}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.screenshot({
      path: testInfo.outputPath(`pos-cart-${size.width}x${size.height}.png`),
    });

    // Selecting a line opens − / +, Discount and Note under it; the others stay one line.
    await rows.nth(1).getByRole('button', { pressed: false }).first().click();
    const selected = page.locator('.cart-row--selected');
    await expect(selected).toHaveCount(1);
    await expect(selected.getByRole('button', { name: /^One more / })).toBeVisible();
    await expect(selected.getByRole('button', { name: 'Discount' })).toBeVisible();
    await expect(selected.getByRole('button', { name: 'Note' })).toBeVisible();
    const others = await page.evaluate(() =>
      [...document.querySelectorAll('.cart-row:not(.cart-row--selected)')].map((r) =>
        Math.round(r.getBoundingClientRect().height),
      ),
    );
    for (const h of others) expect(h).toBeLessThanOrEqual(38);
    // The full name is on the row's tooltip.
    await expect(rows.nth(0).locator('.cart-row__name')).toHaveAttribute('title', /\S/);
  }
  await page.getByRole('button', { name: 'Clear' }).click();
});
