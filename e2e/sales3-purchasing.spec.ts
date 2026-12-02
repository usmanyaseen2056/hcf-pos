import { expect, test, type Page } from '@playwright/test';
import { AYESHA, OWNER, mainMenu, signIn, signOut } from './helpers.js';

/**
 * Phase 08 — the owner's checklist clicked through as a person would: a purchase order for
 * 4 Milano Charcoal, goods in (3 good + 1 damaged), the supplier bill, paying half, and returning
 * the damaged one. Calculations: 10.3 (average cost 750.00) and 16.1–16.3.
 * Runs after the sales tests (file order); no other browser test makes purchase orders.
 */
test.describe.configure({ mode: 'serial' });

async function openSupplier(page: Page, name: string) {
  await page.goto('/suppliers');
  await page.getByRole('table', { name: 'Suppliers' }).getByRole('button', { name }).click();
  await expect(page.getByRole('heading', { name: `Supplier ledger · ${name}` })).toBeVisible();
}

test('08-1/2. PO for 4 Milano Charcoal @ 760; receive 3 good + 1 damaged → average cost 750.00', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await mainMenu(page).getByRole('link', { name: 'Purchases' }).click();
  await page.getByRole('link', { name: 'New purchase order' }).click();
  await page.getByLabel('Supplier', { exact: true }).selectOption({ label: '[Supplier A]' });
  await page.getByLabel(/Add item: search/).fill('Charcoal');
  await page
    .getByRole('list', { name: 'Items found' })
    .getByRole('listitem')
    .filter({ hasText: 'MIL-3-CHR' })
    .getByRole('button', { name: 'Add' })
    .click();
  await page.getByLabel('Qty MIL-3-CHR').fill('4');
  await page.getByLabel('Cost MIL-3-CHR').fill('760');
  await expect(page.getByTestId('po-subtotal')).toHaveText('$3,040.00');
  await expect(page.getByTestId('po-total')).toHaveText('$3,192.00');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: 'Purchase order PO-31' })).toBeVisible();
  await page.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(page.getByTestId('po-status')).toHaveText('Sent');

  await page.getByRole('button', { name: 'Receive goods' }).click();
  await page.getByLabel('Into', { exact: true }).selectOption({ label: 'Warehouse' });
  await page.getByLabel('Receiving now MIL-3-CHR').fill('3');
  await page.getByLabel('Damaged MIL-3-CHR').fill('1');
  await page.getByRole('button', { name: 'Confirm receipt — add to stock' }).click();
  await expect(page.getByTestId('receive-done')).toContainText('PO-31 is now received');
  await expect(page.getByTestId('po-status')).toHaveText('Received');

  // The average cost on the Inventory list (Owner only): (1 × 720 + 3 × 760) / 4 = 750.00.
  await page.goto('/inventory');
  await page.getByLabel('Search product, SKU or color').fill('Milano');
  const row = page.getByRole('row').filter({ hasText: 'Charcoal' }).first();
  await expect(row).toContainText('$750.00');
  // The damaged one waits in Damaged stock.
  await page.goto('/inventory/damaged');
  await expect(page.getByRole('row').filter({ hasText: 'MIL-3-CHR' })).toContainText(
    'Goods receipt GR-',
  );
});

test('08-3/4. enter the bill, pay half → 1,596.00 owed; return the damaged one → 798.00', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await openSupplier(page, '[Supplier A]');
  await page.getByRole('button', { name: 'Enter bill' }).click();
  await expect(page.getByLabel('Amount before GST')).toHaveValue('3040.00');
  await expect(page.getByLabel('GST paid (as on the bill)')).toHaveValue('152.00');
  await page.getByLabel("Supplier's bill number").fill('PI-2287');
  await expect(page.getByTestId('bill-total')).toHaveText('$3,192.00');
  await page.getByRole('button', { name: 'Save bill' }).click();
  await expect(page.getByTestId('bill-done')).toContainText('$3,192.00');
  await page.locator('.dialog__actions').getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Record payment' }).click();
  await page.getByRole('button', { name: 'e-Transfer' }).click();
  await page.getByLabel('Amount paid').fill('1596');
  await page.getByRole('button', { name: 'Save payment' }).click();
  await expect(page.getByTestId('payment-done')).toBeVisible();
  await page.locator('.dialog__actions').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('supplier-balance')).toHaveText('$1,596.00');

  await page.getByRole('button', { name: 'Return items' }).click();
  await page.getByLabel(/Return MIL-3-CHR Warehouse damaged/).fill('1');
  await expect(page.getByTestId('return-credit')).toHaveText('$798.00');
  await page.getByLabel('Why (optional)').fill('Torn arm on arrival');
  await page.getByRole('button', { name: 'Return items' }).last().click();
  await expect(page.getByTestId('return-done')).toContainText('credit $798.00 on bill PI-2287');
  await page.locator('.dialog__actions').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('supplier-balance')).toHaveText('$798.00');
  await expect(page.getByRole('table', { name: 'Bills' })).toContainText('Partly paid');
});

test('08. a Cashier has no Purchases or Suppliers menu', async ({ page }) => {
  await signIn(page, AYESHA);
  await expect(mainMenu(page).getByRole('link', { name: 'Purchases' })).toHaveCount(0);
  await expect(mainMenu(page).getByRole('link', { name: 'Suppliers' })).toHaveCount(0);
  await signOut(page);
});
