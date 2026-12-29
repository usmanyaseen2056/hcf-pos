import { expect, request, test, type APIRequestContext } from '@playwright/test';
import { MARIA, OWNER, signIn } from './helpers.js';

/**
 * "Edit order" (client 2026-12-29, calculations §23.1), in the browser: Oslo Walnut 349.00 at 10%
 * (329.81 with GST) paid by card; the customer swaps it for the Oak (379.00 → 397.95). The old
 * invoice gets credit note 329.81, which pays the new invoice; 68.14 is left to pay. Both invoices
 * show the order history; the sales list shows "edited ×1".
 */
test.describe.configure({ mode: 'serial' });

const H = { 'X-HCF-Request': '1' };
let api: APIRequestContext;

async function get<T>(url: string): Promise<T> {
  const r = await api.get(url, { headers: H });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as T;
}
async function post<T>(url: string, data: object): Promise<T> {
  const r = await api.post(url, { headers: H, data });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as T;
}

let invoice = { id: '', number: 0 };

test.beforeAll(async () => {
  api = await request.newContext({ baseURL: 'http://localhost:5174' });
  await post('/api/auth/sign-in', { username: 'owner', password: 'owner123' });
  const catalog =
    await get<{ kind: string; code?: string; skuId?: string }[]>('/api/sales/catalog');
  const sku = (code: string) => catalog.find((t) => t.code === code)!.skuId!;
  const [walnut, oak] = [sku('OSL-CT-WAL'), sku('OSL-CT-OAK')];
  const ownerId = (
    await get<{ id: string; fullName: string }[]>('/api/approvals/approvers?for=STOCK_MANAGE')
  ).find((a) => a.fullName === 'Owner')!.id;
  const showroom = (await get<{ id: string; name: string }[]>('/api/inventory/locations')).find(
    (l) => l.name === 'Showroom',
  )!;
  for (const skuId of [walnut, oak])
    await post('/api/inventory/adjustments', {
      skuId,
      locationId: showroom.id,
      type: 'ADD',
      quantity: 3,
      reason: 'Count correction',
      note: 'Browser test: edit order',
      approverId: ownerId,
      pin: '1234',
    });
  const sarahId = (await get<{ id: string }[]>('/api/customers?search=Sarah'))[0]!.id;
  const sale = await post<{ id: string; number: number; total: string }>('/api/sales', {
    customerId: sarahId,
    lines: [
      {
        kind: 'ITEM',
        skuId: walnut,
        quantity: 1,
        discount: { type: 'PERCENT', value: '10' },
        fulfilment: 'PICKUP',
      },
    ],
    billDiscount: null,
    deliveryCharge: '0',
  });
  expect(sale.total).toBe('329.81');
  invoice = { id: sale.id, number: sale.number };
  await post(`/api/invoices/${sale.id}/payments/split`, {
    rows: [{ method: 'CARD', amount: '329.81' }],
  });
});
test.afterAll(async () => {
  await api.dispose();
});

test('23.1 swap Walnut → Oak: credit note pays the new invoice, 68.14 to pay, order history', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await page.goto(`/sales/invoices/${invoice.id}`);
  await page.getByTestId('edit-order').click();
  await expect(page).toHaveURL(new RegExp(`/sales/invoices/${invoice.id}/edit$`));
  await expect(page.getByRole('heading', { name: `Edit order #${invoice.number}` })).toBeVisible();
  await expect(page.getByTestId('sale-customer')).toHaveText('Sarah Thompson');
  const pieces = page.getByTestId('order-pieces');
  await expect(pieces.getByTestId('order-line')).toHaveCount(1);
  await expect(page.getByTestId('edit-order-review')).toBeDisabled();
  await pieces.getByRole('button', { name: /^Fewer Oslo Coffee Table/ }).click();
  await expect(pieces.getByTestId('eo-keep')).toHaveText('0');
  await page.getByRole('button', { name: 'Oslo Coffee Table Oak', exact: true }).click();
  await page.getByTestId('edit-order-review').click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('eo-headline')).toHaveText('Customer pays $68.14');
  const moneyBox = dialog.getByTestId('eo-money');
  await expect(moneyBox).toContainText(
    `Credit note for invoice #${invoice.number}: $314.10 + GST $15.71 = $329.81`,
  );
  await expect(moneyBox).toContainText('$329.81 pays the new invoice');
  await expect(moneyBox).toContainText('New invoice: $379.00 + GST $18.95 = $397.95');
  await dialog.getByLabel('Reason').selectOption('Customer changed the order');
  await dialog.getByLabel(/^Approved by/).selectOption({ label: 'Maria S. (Manager)' });
  await dialog.getByLabel('PIN', { exact: true }).fill(MARIA.pin);
  const dir = process.env.SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/edit-order-review.png` });
  await dialog.getByTestId('edit-order-save').click();

  // The new invoice's payment page: 68.14 left to pay.
  await expect(page).toHaveURL(/\/sales\/invoices\/[0-9a-f-]+\/pay$/);
  const newId = /\/sales\/invoices\/([0-9a-f-]+)\/pay$/.exec(page.url())![1]!;
  expect(newId).not.toBe(invoice.id);

  await page.goto(`/sales/invoices/${newId}`);
  await expect(page.getByTestId('invoice-balance')).toHaveText('$68.14');
  const history = page.getByTestId('order-history');
  await expect(history).toContainText('edited ×1');
  await expect(history.getByTestId('order-history-entry')).toHaveCount(2);
  await expect(history.getByRole('link', { name: `Invoice #${invoice.number}` })).toBeVisible();
  await expect(history).toContainText('latest');
  // History: plain lines (owner 2026-12-29), never "0: — → …".
  const lines = page.getByTestId('history-edit-line');
  await expect(lines.nth(0)).toHaveText(
    new RegExp(`^Removed 1 × Oslo Coffee Table.* \\(invoice #${invoice.number}\\)$`),
  );
  await expect(lines.nth(1)).toHaveText(/^Added 1 × Oslo Coffee Table/);
  await expect(page.getByText(/\d: — →/)).toHaveCount(0);
  if (dir) await page.screenshot({ path: `${dir}/edit-order-new-invoice.png` });

  // The old invoice: its credit note and the same history.
  await history.getByRole('link', { name: `Invoice #${invoice.number}` }).click();
  await expect(page.getByText(/CN-\d+ · order changed · \$329\.81/)).toBeVisible();
  await expect(page.getByTestId('order-history')).toContainText('edited ×1');

  // Sales list: "edited ×1" on both invoices of the order.
  await page.goto('/sales');
  await page.getByRole('searchbox').first().fill(String(invoice.number));
  await expect(page.getByTestId('edited-badge').first()).toHaveText(/edited ×1/);
});
