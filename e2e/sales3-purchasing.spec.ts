import { expect, test, type Page } from '@playwright/test';
import { AYESHA, OWNER, signIn, signOut } from './helpers.js';

/**
 * Phase 08 — the owner's checklist ("How to test this phase", steps 1–12) clicked through in order,
 * with every number it promises. Before it starts, the browser tests' own database (hcf_pos_e2e) is
 * reset to exactly what "pnpm db:seed" loads (demo + sample sales + sample purchasing), so it never
 * depends on what earlier tests did. Calculations: 10.3 (average cost 750.00), 16.1–16.3.
 * Selectors are data-testids, so changes of wording do not break it.
 */
test.setTimeout(180_000);

test.beforeAll(async ({ request }) => {
  const r = await request.post('http://127.0.0.1:3199/database/reset-sample');
  expect(r.ok()).toBe(true);
});

const id = (page: Page, testId: string) => page.getByTestId(testId);

async function openSupplier(page: Page, name: string) {
  await page.goto('/suppliers');
  await id(page, `supplier-${name}`).click();
  await expect(id(page, 'supplier-balance')).toBeVisible();
}

test('08 checklist 1–12: PO, goods in, bill, half paid, damaged returned, Re-stock, Cashier', async ({
  page,
}) => {
  await signIn(page, OWNER);

  // 1. New purchase order: 4 × Milano Charcoal @ 760 → 3,040.00 + 152.00 = 3,192.00.
  await page.goto('/purchases/orders/new');
  await id(page, 'po-supplier').selectOption({ label: '[Supplier A]' });
  await id(page, 'po-item-search').fill('Charcoal');
  await id(page, 'po-add-MIL-3-CHR').click();
  await id(page, 'po-qty-MIL-3-CHR').fill('4');
  await id(page, 'po-cost-MIL-3-CHR').fill('760');
  await expect(id(page, 'po-subtotal')).toHaveText('$3,040.00');
  await expect(id(page, 'po-gst')).toHaveText('$152.00');
  await expect(id(page, 'po-total')).toHaveText('$3,192.00');

  // 2. Save draft → PO-31; Mark as sent.
  await id(page, 'po-save').click();
  await expect(id(page, 'po-title')).toHaveText('Purchase order PO-31');
  await expect(id(page, 'po-status')).toHaveText('Draft');
  await id(page, 'po-send').click();
  await expect(id(page, 'po-status')).toHaveText('Sent');

  // 3. Receive 3 good + 1 damaged into the Warehouse.
  await id(page, 'po-receive').click();
  await id(page, 'gr-location').selectOption({ label: 'Warehouse' });
  await id(page, 'gr-good-MIL-3-CHR').fill('3');
  await id(page, 'gr-damaged-MIL-3-CHR').fill('1');
  await id(page, 'gr-confirm').click();
  await expect(id(page, 'receive-done')).toContainText('GR-2');
  await expect(id(page, 'po-status')).toHaveText('Received');

  // 4. Average cost on the Inventory list: (1 × 720 + 3 × 760) / 4 = 750.00 (was 720.00).
  await page.goto('/inventory');
  await id(page, 'inventory-search').fill('MIL-3-CHR');
  await expect(id(page, 'inventory-cost-MIL-3-CHR')).toHaveText('$750.00');
  await expect(id(page, 'inventory-warehouse-MIL-3-CHR')).toHaveText('5'); // 4 good + 1 damaged

  // 5. The damaged one waits in Damaged stock, from GR-2.
  await page.goto('/inventory/damaged');
  await expect(id(page, 'damaged-qty-MIL-3-CHR')).toHaveText('1');
  await expect(id(page, 'damaged-source-MIL-3-CHR')).toHaveText('Goods receipt GR-2');

  // 6. Enter bill PI-2287, pre-filled 3,040.00 + GST 152.00 = 3,192.00.
  await openSupplier(page, '[Supplier A]');
  await expect(id(page, 'supplier-balance')).toHaveText('$0.00');
  await id(page, 'supplier-bill').click();
  await expect(id(page, 'bill-subtotal')).toHaveValue('3040.00');
  await expect(id(page, 'bill-gst')).toHaveValue('152.00');
  await id(page, 'bill-no').fill('PI-2287');
  await expect(id(page, 'bill-total')).toHaveText('$3,192.00');
  await id(page, 'bill-save').click();
  await expect(id(page, 'bill-done')).toContainText('$3,192.00');
  await id(page, 'bill-close').click();
  await expect(id(page, 'supplier-balance')).toHaveText('$3,192.00');

  // 7. Pay half by e-Transfer → we owe 1,596.00.
  await id(page, 'supplier-pay').click();
  await id(page, 'pay-method-ETRANSFER').click();
  await id(page, 'pay-amount').fill('1596');
  await id(page, 'pay-save').click();
  await expect(id(page, 'payment-done')).toBeVisible();
  await id(page, 'pay-close').click();
  await expect(id(page, 'supplier-balance')).toHaveText('$1,596.00');

  // 8. Return the damaged one: credit 760.00 + 38.00 = 798.00 → we owe 798.00, bill Partly paid.
  await id(page, 'supplier-return').click();
  await id(page, 'return-qty-MIL-3-CHR-Warehouse-DAMAGED').fill('1');
  await expect(id(page, 'return-credit')).toHaveText('$798.00');
  await id(page, 'return-save').click();
  await expect(id(page, 'return-done')).toContainText('$798.00');
  await id(page, 'return-close').click();
  await expect(id(page, 'supplier-balance')).toHaveText('$798.00');
  await page.getByRole('tab', { name: 'Bills' }).click();
  await expect(id(page, 'bill-status-PI-2287')).toHaveText('Partly paid');
  await page.getByRole('tab', { name: 'Ledger' }).click();

  // 9. The Charcoal line has left Damaged stock; the Warehouse still has 4 good ones.
  await page.goto('/inventory/damaged');
  await expect(id(page, 'damaged-LUN-RC-BRN')).toBeVisible(); // the list has loaded
  await expect(id(page, 'damaged-MIL-3-CHR')).toHaveCount(0);
  await page.goto('/inventory');
  await id(page, 'inventory-search').fill('MIL-3-CHR');
  await expect(id(page, 'inventory-warehouse-MIL-3-CHR')).toHaveText('4');
  await expect(id(page, 'inventory-cost-MIL-3-CHR')).toHaveText('$750.00');

  // 10. Sample data: [Supplier B] owes 844.00; Re-stock shows Oslo Walnut "On order 4" (PO-30).
  await openSupplier(page, '[Supplier B]');
  await expect(id(page, 'supplier-balance')).toHaveText('$844.00');
  await page.goto('/inventory/restock');
  await expect(id(page, 'restock-on-order-OSL-CT-WAL')).toHaveText('4');

  // 11. Create purchase orders → drafts with links; open one and print it (PDF).
  await id(page, 'restock-create-orders').click();
  const made = id(page, 'restock-orders');
  await expect(made).toContainText('PO-32');
  await made.getByRole('link').first().click();
  await expect(id(page, 'po-status')).toHaveText('Draft');
  const pdf = page
    .context()
    .waitForEvent('response', (r) => /\/api\/purchasing\/orders\/[0-9a-f-]+\/pdf$/.test(r.url()));
  await id(page, 'po-print').click();
  expect((await pdf).headers()['content-type']).toBe('application/pdf');
  for (const p of page.context().pages()) if (p !== page) await p.close();
  await id(page, 'po-email-close').click();
  await signOut(page);

  // 12. A Cashier has no Purchases or Suppliers menu.
  await signIn(page, AYESHA);
  await expect(id(page, 'menu-pos')).toBeVisible();
  await expect(id(page, 'menu-purchases')).toHaveCount(0);
  await expect(id(page, 'menu-suppliers')).toHaveCount(0);
});

test('supplier page at 1920 and 1366: the details get most of the width; ledger columns do not wrap', async ({
  page,
}) => {
  await signIn(page, OWNER);
  for (const [width, height] of [
    [1920, 1080],
    [1366, 768],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openSupplier(page, '[Supplier B]');
    const ledger = page.getByRole('region', { name: /^Supplier ledger / });
    await expect(ledger.locator('table').first()).toBeVisible();
    const list = page.locator('.two-col--list-first > section').first();
    const listBox = (await list.boundingBox())!;
    const ledgerBox = (await ledger.boundingBox())!;
    // Wide: the details beside a narrower list; smaller screens: the details below the list.
    if (width === 1920) expect(ledgerBox.width).toBeGreaterThan(listBox.width * 2);
    else expect(ledgerBox.y).toBeGreaterThan(listBox.y + listBox.height - 1);
    // No ledger cell has its text on two lines.
    const wrapped = await ledger
      .locator('table')
      .first()
      .evaluate((table) =>
        [...table.querySelectorAll('th, td')]
          .filter((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
            return tops.size > 1;
          })
          .map((cell) => cell.textContent),
      );
    expect(wrapped, `wrapped at ${width}px`).toEqual([]);
  }
});
