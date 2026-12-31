import { expect, request, test, type APIRequestContext } from '@playwright/test';
import { OWNER, signIn } from './helpers.js';

/**
 * "Cancel some pieces" (client 2026-12-28, calculations §22). Since client 2026-12-31 the invoice
 * page no longer offers the button (Edit invoice removes pieces); the API stays and pieces
 * cancelled that way still show on the invoice. Here: invoice 3.1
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
let ownerId = '';
const cancelPieces = (id: string, componentId: string, reason: string) =>
  post(`/api/invoices/${id}/cancel-pieces`, {
    items: [{ componentId, quantity: 1 }],
    reason,
    approverId: ownerId,
    pin: '1234',
  });

test.beforeAll(async () => {
  api = await request.newContext({ baseURL: 'http://localhost:5174' });
  await post('/api/auth/sign-in', { username: 'owner', password: 'owner123' });
  const catalog =
    await get<{ kind: string; code?: string; skuId?: string }[]>('/api/sales/catalog');
  const sku = (code: string) => catalog.find((t) => t.code === code)!.skuId!;
  const [milano, oslo] = [sku('MIL-3-GRY'), sku('OSL-CT-WAL')];
  ownerId = (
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
  // Client 2026-12-31: no "Cancel some pieces" button; Edit invoice and Cancel order side by side.
  await expect(page.getByRole('button', { name: 'Cancel some pieces' })).toHaveCount(0);
  const actions = page.getByTestId('invoice-actions');
  await expect(actions.getByRole('link', { name: 'Edit invoice' })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Cancel order' })).toBeVisible();
  const [edit, cancel] = await Promise.all([
    actions.getByRole('link', { name: 'Edit invoice' }).boundingBox(),
    actions.getByRole('button', { name: 'Cancel order' }).boundingBox(),
  ]);
  expect(Math.round(edit!.y)).toBe(Math.round(cancel!.y)); // one row

  const detail = await get<{
    lines: { description: string; components: { id: string }[] }[];
  }>(`/api/invoices/${invoice.id}`);
  const osloPiece = detail.lines.find((l) => l.description.includes('Oslo'))!.components[0]!.id;
  await cancelPieces(invoice.id, osloPiece, 'Item not available');
  await page.reload();

  await expect(page.getByTestId('invoice-balance')).toHaveText('$946.90');
  await expect(page.getByText(/CN-\d+ · pieces cancelled · \$329\.81/)).toBeVisible();
  await expect(page.getByTestId('cancelled-pieces')).toHaveText('1 cancelled');
  await expect(
    page.getByRole('heading', { name: new RegExp(`#${invoice.number}`) }).first(),
  ).toBeVisible();
  // The whole order can no longer be cancelled (it has a credit note); Edit invoice still can.
  await expect(page.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Edit invoice' })).toBeVisible();
  const dir = process.env.SCREENSHOT_DIR;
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
  await cancelPieces(sale.id, componentId, 'Customer changed mind');

  await signIn(page, OWNER);
  await page.goto(`/sales/invoices/${sale.id}`);
  await expect(page.getByTestId('cancelled-pieces')).toHaveText('1 cancelled');
  // The delivery is still booked, with one table on it.
  const after = await get<{ deliveries: { status: string; items: number }[] }>(
    `/api/invoices/${sale.id}`,
  );
  expect(after.deliveries).toEqual([expect.objectContaining({ status: 'SCHEDULED', items: 1 })]);
});
