import { expect, request, test, type APIRequestContext } from '@playwright/test';
import { MARIA, OWNER, signIn } from './helpers.js';

/**
 * "Cancel some pieces" (client 2026-12-28, calculations §22), in the browser: invoice 3.1
 * (Milano 1,299.00 + Oslo 349.00 at 10% + delivery 79.00 = 1,776.71) with a 500.00 card advance;
 * the Oslo is cancelled on a credit note of 329.81, the balance goes from 1,276.71 to 946.90, the
 * Milano stays to be delivered, with the same invoice number.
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
  const [milano, oslo] = [sku('MIL-3-GRY'), sku('OSL-CT-WAL')];
  const ownerId = (
    await get<{ id: string; fullName: string }[]>('/api/approvals/approvers?for=STOCK_MANAGE')
  ).find((a) => a.fullName === 'Owner')!.id;
  const showroom = (await get<{ id: string; name: string }[]>('/api/inventory/locations')).find(
    (l) => l.name === 'Showroom',
  )!;
  for (const skuId of [milano, oslo])
    await post('/api/inventory/adjustments', {
      skuId,
      locationId: showroom.id,
      type: 'ADD',
      quantity: 4,
      reason: 'Count correction',
      note: 'Browser test: cancel some pieces',
      approverId: ownerId,
      pin: '1234',
    });
  const sarahId = (await get<{ id: string }[]>('/api/customers?search=Sarah'))[0]!.id;
  const sale = await post<{ id: string; number: number; total: string }>('/api/sales', {
    customerId: sarahId,
    lines: [
      { kind: 'ITEM', skuId: milano, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
      {
        kind: 'ITEM',
        skuId: oslo,
        quantity: 1,
        discount: { type: 'PERCENT', value: '10' },
        fulfilment: 'DELIVERY',
      },
    ],
    billDiscount: null,
    deliveryCharge: '79.00',
  });
  expect(sale.total).toBe('1776.71');
  invoice = { id: sale.id, number: sale.number };
  await post(`/api/invoices/${sale.id}/payments/split`, {
    rows: [{ method: 'CARD', amount: '500.00' }],
  });
});
test.afterAll(async () => {
  await api.dispose();
});

test('cancel the Oslo only: credit note 329.81, balance 946.90, the Milano stays', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await page.goto(`/sales/invoices/${invoice.id}`);
  await expect(page.getByTestId('invoice-balance')).toHaveText('$1,276.71');
  await page.getByRole('button', { name: 'Cancel some pieces' }).click();
  const dialog = page.getByRole('dialog');
  const pieces = dialog.getByRole('table', { name: 'Pieces to cancel' });
  await expect(pieces.getByRole('row')).toHaveCount(3); // heading + Milano + Oslo
  await dialog.getByLabel(/^Cancel Oslo/).selectOption('1');
  const preview = dialog.getByTestId('cancel-pieces-preview');
  await expect(preview).toContainText('Credit note: $314.10 + GST $15.71 = $329.81');
  await expect(preview).toContainText('$329.81 off the balance still owed');
  await expect(preview).toContainText('New amount due: $946.90');
  await dialog.getByLabel('Reason').selectOption('Item not available');
  await dialog.getByLabel('Approved by').selectOption({ label: 'Maria S. (Manager)' });
  await dialog.getByLabel('Manager / Owner PIN').fill(MARIA.pin);
  const dir = process.env.SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/cancel-some-pieces.png` });
  await dialog.getByRole('button', { name: 'Cancel these pieces' }).click();
  await expect(dialog).toHaveCount(0);

  await expect(page.getByTestId('invoice-balance')).toHaveText('$946.90');
  await expect(page.getByText(/CN-\d+ · pieces cancelled · \$329\.81/)).toBeVisible();
  await expect(page.getByTestId('cancelled-pieces')).toHaveText('1 cancelled');
  await expect(
    page.getByRole('heading', { name: new RegExp(`#${invoice.number}`) }).first(),
  ).toBeVisible();
  // The Milano can still be cancelled; the whole order can no longer be (it has a credit note).
  await expect(page.getByRole('button', { name: 'Cancel some pieces' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
  if (dir) await page.screenshot({ path: `${dir}/cancel-some-pieces-done.png` });
});

test('owner 2026-12-28: a piece on a scheduled delivery is cancelled and comes off the delivery', async ({
  page,
}) => {
  const catalog =
    await get<{ kind: string; code?: string; skuId?: string }[]>('/api/sales/catalog');
  const oslo = catalog.find((t) => t.code === 'OSL-CT-WAL')!.skuId!;
  const sarahId = (await get<{ id: string }[]>('/api/customers?search=Sarah'))[0]!.id;
  const sale = await post<{ id: string; number: number }>('/api/sales', {
    customerId: sarahId,
    lines: [{ kind: 'ITEM', skuId: oslo, quantity: 2, discount: null, fulfilment: 'DELIVERY' }],
    billDiscount: null,
    deliveryCharge: '0',
  });
  const comps = await get<{ lines: { components: { id: string }[] }[] }>(
    `/api/invoices/${sale.id}`,
  );
  const componentId = comps.lines[0]!.components[0]!.id;
  const people = await get<{ id: string }[]>('/api/deliveries/people');
  await post(`/api/invoices/${sale.id}/deliveries`, {
    type: 'DELIVERY',
    date: '2027-01-15',
    deliveryPersonId: people[0]!.id,
    driverPay: '60.00',
    items: [{ componentId, quantity: 2 }],
  });

  await signIn(page, OWNER);
  await page.goto(`/sales/invoices/${sale.id}`);
  await page.getByRole('button', { name: 'Cancel some pieces' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('cp-on-delivery')).toHaveText(
    /^On delivery DN-\d+ \(January 15, 2027\) — it will be removed from that delivery$/,
  );
  await dialog.getByLabel(/^Cancel Oslo/).selectOption('1');
  await expect(dialog.getByTestId('cancel-pieces-preview')).toContainText('Credit note:');
  await dialog.getByLabel('Approved by').selectOption({ label: 'Maria S. (Manager)' });
  await dialog.getByLabel('Manager / Owner PIN').fill(MARIA.pin);
  await dialog.getByRole('button', { name: 'Cancel these pieces' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('cancelled-pieces')).toHaveText('1 cancelled');
  // The delivery is still booked, with one table on it.
  const after = await get<{ deliveries: { status: string; items: number }[] }>(
    `/api/invoices/${sale.id}`,
  );
  expect(after.deliveries).toEqual([expect.objectContaining({ status: 'SCHEDULED', items: 1 })]);
});
