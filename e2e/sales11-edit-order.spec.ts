import { expect, request, test, type APIRequestContext } from '@playwright/test';
import { MARIA, OWNER, signIn } from './helpers.js';

/**
 * "Edit order" (client decision 2026-12-30, calculations §25), in the browser: Oslo Walnut 349.00 at
 * 10% (329.81 with GST) paid by card; the customer swaps it for the Oak (379.00 → 397.95). The SAME
 * invoice is revised in place (same number, "Revised … (revision 1)"), 68.14 is left to pay, the
 * earlier version is listed as Superseded and the sales list shows "revised ×1". No new number.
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

test('25.1 swap Walnut → Oak: the same invoice is revised, 68.14 to pay, the old version kept', async ({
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
  await expect(moneyBox).toContainText('Invoice total: $329.81 → $397.95 (+$68.14)');
  await expect(moneyBox).toContainText('New total: $379.00 + GST $18.95 = $397.95');
  await expect(moneyBox).toContainText('$68.14 still to pay on this invoice');
  await expect(dialog.getByTestId('eo-lines')).toContainText('taken off');
  await dialog.getByLabel('Reason').selectOption('Customer changed the order');
  await dialog.getByLabel(/^Approved by/).selectOption({ label: 'Maria S. (Manager)' });
  await dialog.getByLabel('PIN', { exact: true }).fill(MARIA.pin);
  const dir = process.env.SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/edit-order-review.png` });
  await dialog.getByTestId('edit-order-save').click();

  // The same invoice's payment page: 68.14 left to pay.
  await expect(page).toHaveURL(new RegExp(`/sales/invoices/${invoice.id}/pay$`));

  await page.goto(`/sales/invoices/${invoice.id}`);
  await expect(page.getByRole('heading', { name: `Invoice #${invoice.number}` })).toBeVisible();
  await expect(page.getByTestId('invoice-revised')).toHaveText(/^Revised .+ \(revision 1\)$/);
  await expect(page.getByTestId('invoice-balance')).toHaveText('$68.14');
  const revisions = page.getByTestId('invoice-revisions');
  await expect(revisions.getByTestId('invoice-revision')).toHaveCount(2);
  await expect(revisions.getByTestId('invoice-revision').nth(0)).toContainText('As issued');
  await expect(revisions.getByTestId('invoice-revision').nth(0)).toContainText('$329.81');
  await expect(revisions.getByTestId('invoice-revision').nth(0)).toContainText('Superseded');
  await expect(revisions.getByTestId('invoice-revision').nth(1)).toContainText('$397.95');
  await expect(revisions.getByTestId('invoice-revision').nth(1)).toContainText('Current');
  await expect(revisions.getByRole('button', { name: 'Open / print' })).toHaveCount(1);
  // History: plain lines (owner 2026-12-29), never "0: — → …".
  const lines = page.getByTestId('history-edit-line');
  await expect(lines.nth(0)).toHaveText(/^Removed 1 × Oslo Coffee Table/);
  await expect(lines.nth(1)).toHaveText(/^Added 1 × Oslo Coffee Table/);
  await expect(page.getByText(/\d: — →/)).toHaveCount(0);
  if (dir) await page.screenshot({ path: `${dir}/edit-order-revised-invoice.png` });

  // The earlier version opens as its own PDF.
  const old = await api.get(`/api/invoices/${invoice.id}`, { headers: H });
  const detail = (await old.json()) as { revisions: { documentId: string | null }[] };
  const pdf = await api.get(
    `/api/documents/invoice-version/${detail.revisions[0]!.documentId}.pdf`,
    {
      headers: H,
    },
  );
  expect(pdf.ok()).toBe(true);
  expect(pdf.headers()['content-type']).toContain('application/pdf');

  // Sales list: "revised ×1", one row for the order (no new invoice).
  await page.goto('/sales');
  await page.getByRole('searchbox').first().fill(String(invoice.number));
  await expect(page.getByTestId('revised-badge').first()).toHaveText(/revised ×1/);
});
