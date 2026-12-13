import { expect, test, type Page } from '@playwright/test';
import { AYESHA, OWNER, openSettingsTab, signIn, signOut } from './helpers.js';

/**
 * Service lines (client 2026-12-13) in the browser: Settings → Services; a sale with Assembly $75;
 * a price adjustment that needs a PIN; an estimate with a service, converted to an invoice.
 */
const id = (page: Page, testId: string) => page.getByTestId(testId);
const line = (page: Page, name: string) => page.getByLabel(`Line ${name}`, { exact: true });
const snap = async (page: Page, name: string) => {
  if (process.env.SCREENSHOT_DIR)
    await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png` });
};

async function newSale(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/pos');
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.getByRole('button', { name: /^(Choose customer|Change \/ New)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Search customers').fill('Sarah');
  await dialog.getByRole('button', { name: /^Sarah Thompson/ }).click();
}
async function addService(page: Page, name: string, note?: string, amount?: string, off = false) {
  await id(page, 'pos-add-service').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Service').selectOption({ label: name });
  if (off) await dialog.getByRole('button', { name: 'Take off the price' }).click();
  if (amount) await dialog.getByLabel(/before GST/).fill(amount);
  if (note) await dialog.getByLabel(/^Note/).fill(note);
  await snap(page, `service-dialog${off ? '-off' : ''}`);
  await dialog.getByRole('button', { name: 'Add to sale' }).click();
  await expect(dialog).toHaveCount(0);
}

test('Settings → Services: Assembly and Price adjustment; add one and change it', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Services');
  const row = (name: string) => page.getByRole('row').filter({ hasText: name });
  await expect(row('Assembly')).toContainText('$75.00');
  await expect(row('Assembly')).toContainText('Taxable');
  await expect(row('Price adjustment')).toContainText('Active');
  await page.getByRole('button', { name: '+ Add service' }).click();
  await page.getByLabel('Service name').fill('Old sofa removal');
  await page.getByLabel('Default price').fill('40');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(row('Old sofa removal')).toContainText('$40.00');
  await snap(page, 'settings-services');
  await row('Old sofa removal').getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Active (offered on the sale screen)').uncheck();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(row('Old sofa removal')).toContainText('Inactive');
});

test('sale with Assembly $75 → GST 3.75, total 78.75; price editable; invoice shows the note', async ({
  page,
}) => {
  await signIn(page, AYESHA);
  await newSale(page);
  await addService(page, 'Assembly', 'Bedroom, 2nd floor');
  await expect(line(page, 'Assembly')).toContainText('$75.00');
  await expect(line(page, 'Assembly')).toContainText('Bedroom, 2nd floor');
  await expect(id(page, 'sale-gst')).toHaveText('$3.75');
  await expect(id(page, 'sale-total')).toHaveText('$78.75');

  // The price can be changed on the sale, and back.
  const price = async (amount: string) => {
    await line(page, 'Assembly').getByRole('button', { name: 'Edit price or note' }).click();
    await page
      .getByRole('dialog')
      .getByLabel(/before GST/)
      .fill(amount);
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  };
  await price('90.00');
  await expect(id(page, 'sale-total')).toHaveText('$94.50');
  await price('75.00');
  await expect(id(page, 'sale-total')).toHaveText('$78.75');

  // With a product: GST once, on both together (cushions 45.99 + 75.00 = 120.99 → 6.05).
  await page.getByRole('button', { name: 'Accent Cushion Set Gold', exact: true }).click();
  await expect(id(page, 'sale-subtotal')).toHaveText('$120.99');
  await expect(id(page, 'sale-gst')).toHaveText('$6.05');
  await expect(id(page, 'sale-total')).toHaveText('$127.04');

  // Money off: a cashier needs a Manager or Owner PIN; the confirm button asks for it.
  await addService(page, 'Price adjustment', 'Sofa price difference', '10.00', true);
  await expect(id(page, 'sale-total')).toHaveText('$116.54');
  await expect(line(page, 'Price adjustment')).toContainText('-$10.00');
  await expect(line(page, 'Price adjustment')).toContainText('PIN needed');
  await snap(page, 'pos-services');
  await line(page, 'Price adjustment').getByRole('button', { name: 'Remove' }).click();
  await expect(id(page, 'sale-total')).toHaveText('$127.04');

  await id(page, 'pos-confirm').click();
  await expect(id(page, 'pay-balance')).toContainText('127.04');
  await page.goto(page.url().replace(/\/pay$/, ''));
  const row = page.getByRole('table', { name: 'Items' }).getByRole('row', { name: /^Assembly/ });
  await expect(row).toContainText('Bedroom, 2nd floor');
  await expect(row).toContainText('$75.00');
  await snap(page, 'invoice-service');
  await signOut(page);
});

test('estimate with a service → convert to invoice keeps it, same total', async ({ page }) => {
  await signIn(page, OWNER);
  await newSale(page);
  await page.getByRole('button', { name: 'Accent Cushion Set Gold', exact: true }).click();
  await addService(page, 'Assembly', 'Bedroom');
  await addService(page, 'Price adjustment', 'Cushion price difference', '9.00', true);
  await expect(id(page, 'sale-total')).toHaveText('$117.59'); // 111.99 + 5.60
  await id(page, 'pos-estimate').click();
  await id(page, 'estimate-save').click();
  await expect(page.getByRole('heading', { name: /^Estimate E-\d+$/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Assembly — Bedroom/ })).toContainText('$75.00');
  await snap(page, 'estimate-service');
  await id(page, 'estimate-approve').click();
  await expect(id(page, 'estimate-status')).toHaveText('Approved');
  await id(page, 'estimate-mark-sent').click();
  await expect(id(page, 'estimate-status')).toHaveText('Sent');
  await id(page, 'estimate-accept').click();
  await expect(id(page, 'estimate-status')).toHaveText('Accepted');
  await id(page, 'estimate-convert').click();
  await expect(page.getByText(/^Invoice #\d+ · Sarah Thompson$/)).toBeVisible();
  await expect(id(page, 'pay-balance')).toContainText('117.59');
  const invoiceUrl = page.url().replace(/\/pay$/, '');
  const invoiceId = invoiceUrl.split('/').pop()!;
  await page.goto(invoiceUrl);
  const items = page.getByRole('table', { name: 'Items' });
  await expect(items.getByRole('row', { name: /^Assembly/ })).toContainText('$75.00');
  await expect(items.getByRole('row', { name: /^Price adjustment/ })).toContainText('-$9.00');
  const pdf = await page.request.get(`/api/documents/invoice/${invoiceId}.pdf`);
  expect(pdf.status()).toBe(200);
  if (process.env.SCREENSHOT_DIR)
    (await import('node:fs')).writeFileSync(
      `${process.env.SCREENSHOT_DIR}/invoice-services.pdf`,
      await pdf.body(),
    );
});
