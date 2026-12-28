import { expect, test, type Page } from '@playwright/test';
import { mainMenu, OWNER, signIn } from './helpers.js';

/**
 * Client 2026-12-28: an Amount discount on a line of 2 chairs is "$ off each" by default
 * (2 × $10.00 = $20.00 off), and grows with the quantity; "$ off this line" stays one amount.
 * Nothing is confirmed here: the cart only.
 */
const ITEM = 'Aria Dining Chair Beige';
const line = (page: Page) => page.getByLabel(/^Line Aria Dining Chair/);

async function discountDialog(page: Page) {
  await line(page).getByRole('button', { name: 'Discount', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Amount ($)' }).click();
  return dialog;
}

test('"$ off each": 2 × $10.00 = $20.00, then + → $30.00; "$ off this line" stays $10.00', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await mainMenu(page).getByRole('link', { name: 'POS (New Sale)' }).click();
  await page.getByRole('button', { name: ITEM, exact: true }).click();
  await line(page)
    .getByRole('button', { name: /^One more/ })
    .click();
  await expect(line(page).getByLabel(/^Quantity/)).toHaveText('2');

  let dialog = await discountDialog(page);
  await expect(dialog.getByRole('button', { name: '$ off each' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByLabel('Discount', { exact: true }).fill('10');
  await expect(dialog.getByTestId('discount-each')).toHaveText('2 × $10.00 = $20.00 off');
  await dialog.getByRole('button', { name: 'Apply discount' }).click();
  await expect(line(page).getByTestId('line-discount')).toHaveText(
    'Discount $10.00 each (−$20.00)',
  );
  // One more chair: its $10.00 comes off too.
  await line(page)
    .getByRole('button', { name: /^One more/ })
    .click();
  await expect(line(page).getByTestId('line-discount')).toHaveText(
    'Discount $10.00 each (−$30.00)',
  );

  // "$ off this line": one amount, whatever the quantity.
  dialog = await discountDialog(page);
  await dialog.getByRole('button', { name: '$ off this line' }).click();
  await dialog.getByLabel('Discount', { exact: true }).fill('10');
  await expect(dialog.getByTestId('discount-each')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Apply discount' }).click();
  await expect(line(page).getByTestId('line-discount')).toHaveText('Discount −$10.00');
  await line(page)
    .getByRole('button', { name: /^One less/ })
    .click();
  await expect(line(page).getByTestId('line-discount')).toHaveText('Discount −$10.00');
});
