import { expect, test, type Page } from '@playwright/test';
import { AYESHA, signIn } from './helpers.js';

/**
 * Owner testing A1 + A3 (2026-12-05): Mark Lee buys the Accent Cushion Set ($48.29), pays $20 by
 * card (back on the invoice: $28.29 owed), then the rest in cash (cash due $28.30). "Customer takes
 * it now" hands the item over with the last payment, so the invoice shows it
 * picked up and the Showroom has one cushion set fewer. (Walk-in removed on 2026-12-11: every sale
 * has a named customer.)
 */
const id = (page: Page, testId: string) => page.getByTestId(testId);

async function showroomCushions(page: Page): Promise<number> {
  await page.goto('/inventory');
  await id(page, 'inventory-search').fill('ACC-CS-GLD');
  const cell = id(page, 'inventory-showroom-ACC-CS-GLD');
  await expect(cell).toHaveText(/^\d+$/);
  return Number(await cell.textContent());
}

test('A1/A3. Mark Lee: $20 card + $28.30 cash → paid, picked up, Showroom stock −1', async ({
  page,
}) => {
  await signIn(page, AYESHA);
  const before = await showroomCushions(page);

  await page.goto('/pos');
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.getByRole('button', { name: /^(Choose customer|Change \/ New)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Search customers').fill('Mark');
  await dialog.getByRole('button', { name: /^Mark Lee/ }).click();
  await expect(id(page, 'sale-customer')).toHaveText('Mark Lee');
  await page.getByRole('button', { name: 'Accent Cushion Set Gold', exact: true }).click();
  await expect(id(page, 'sale-total')).toHaveText('$48.29');
  await page.getByRole('button', { name: 'Confirm sale & take payment' }).click();

  // 1st payment: $20 by card (Part payment). Back on the invoice: $28.29 still to pay.
  await expect(id(page, 'pay-balance')).toHaveText('$48.29');
  await id(page, 'pay-method-CARD').click();
  await id(page, 'pay-mode-PART').click();
  await page.getByLabel('Part payment amount').fill('20');
  await expect(id(page, 'pay-remaining')).toHaveText('$28.29');
  await expect(id(page, 'pay-take-now')).toHaveCount(0); // not paid in full by this payment
  await id(page, 'pay-confirm').click();
  await expect(id(page, 'invoice-balance')).toHaveText('$28.29');
  for (const p of page.context().pages()) if (p !== page) await p.close();
  await page.getByRole('link', { name: 'Take payment' }).click();
  await expect(id(page, 'pay-balance')).toHaveText('$28.29');

  // 2nd payment: cash, full amount = cash due $28.30 (rounded only now), customer takes it now.
  await id(page, 'pay-method-CASH').click();
  await id(page, 'pay-mode-FULL').click();
  await expect(id(page, 'pay-mode-FULL')).toContainText('cash due $28.30');
  await page.getByLabel('Cash tendered').fill('30');
  await expect(id(page, 'pay-change')).toHaveText('Change $1.70');
  await expect(id(page, 'pay-remaining')).toHaveText('$0.00');
  await expect(id(page, 'pay-take-now')).not.toBeChecked();
  await id(page, 'pay-take-now').check();
  await id(page, 'pay-confirm').click();

  // The invoice: paid, the cushion set picked up.
  await expect(id(page, 'invoice-balance')).toHaveText('$0.00');
  await expect(page.getByTestId(/^delivery-status-DN-/)).toHaveText('Picked up');
  for (const p of page.context().pages()) if (p !== page) await p.close();

  expect(await showroomCushions(page)).toBe(before - 1);
});
