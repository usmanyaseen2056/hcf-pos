import { expect, request, test, type APIRequestContext, type Page } from '@playwright/test';
import { AYESHA, MARIA, signIn } from './helpers.js';

/**
 * Phase 07 — returns, exchanges and store credit, clicked through as a person would. Runs after
 * sales.spec.ts (file order), so the Phase 05/06 invoice numbers there stay 184, 185 …
 * The finished sales it needs (sold, paid, picked up) are made through the API as the Owner.
 * The return window and its Owner override are tested in apps/api/test/returns.test.ts.
 */
test.describe.configure({ mode: 'serial' });

let api: APIRequestContext;
const H = { 'X-HCF-Request': '1' };

test.beforeAll(async () => {
  api = await request.newContext({ baseURL: 'http://localhost:5174' });
  const r = await api.post('/api/auth/sign-in', {
    headers: H,
    data: { username: 'owner', password: 'owner123' },
  });
  expect(r.ok()).toBe(true);
  // The Phase 05/06 tests sold the Oslo tables: count 5 more of each into the Showroom.
  const catalog =
    await get<{ kind: string; code?: string; skuId?: string }[]>('/api/sales/catalog');
  const showroom = (await get<{ id: string; name: string }[]>('/api/inventory/locations')).find(
    (l) => l.name === 'Showroom',
  )!;
  const ownerId = (
    await get<{ id: string; fullName: string }[]>('/api/approvals/approvers?for=STOCK_MANAGE')
  ).find((a) => a.fullName === 'Owner')!.id;
  for (const code of ['OSL-CT-WAL', 'OSL-CT-OAK'])
    await post('/api/inventory/adjustments', {
      skuId: catalog.find((t) => t.code === code)!.skuId,
      locationId: showroom.id,
      type: 'ADD',
      quantity: 5,
      reason: 'Count correction',
      note: 'Browser test: returns',
      approverId: ownerId,
      pin: '1234',
    });
});
test.afterAll(async () => {
  await api.dispose();
});

async function get<T>(url: string): Promise<T> {
  const r = await api.get(url, { headers: H });
  expect(r.ok()).toBe(true);
  return (await r.json()) as T;
}
async function post<T>(url: string, data: object): Promise<T> {
  const r = await api.post(url, { headers: H, data });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as T;
}

/** Sarah buys these (pickup), pays by card, and takes them home today. */
async function finishedSale(codes: { code: string; pct?: string }[]) {
  const catalog =
    await get<{ kind: string; code?: string; skuId?: string }[]>('/api/sales/catalog');
  const customers = await get<{ id: string; firstName: string }[]>('/api/customers?search=Sarah');
  const lines = codes.map(({ code, pct }) => ({
    kind: 'ITEM',
    skuId: catalog.find((t) => t.kind === 'ITEM' && t.code === code)!.skuId,
    quantity: 1,
    discount: pct ? { type: 'PERCENT', value: pct } : null,
    fulfilment: 'PICKUP',
  }));
  const sale = await post<{ id: string; total: string }>('/api/sales', {
    customerId: customers[0]!.id,
    lines,
    billDiscount: null,
    deliveryCharge: '0',
  });
  await post(`/api/invoices/${sale.id}/payments`, { method: 'CARD', amount: sale.total });
  const detail = await get<{ lines: { components: { id: string; quantity: number }[] }[] }>(
    `/api/invoices/${sale.id}`,
  );
  const items = detail.lines.flatMap((l) =>
    l.components.map((c) => ({ componentId: c.id, quantity: c.quantity })),
  );
  const locations = await get<{ id: string; name: string }[]>('/api/inventory/locations');
  const d = await post<{ id: string }>(`/api/invoices/${sale.id}/deliveries`, {
    type: 'PICKUP',
    date: new Date().toISOString().slice(0, 10),
    items,
  });
  await post(`/api/deliveries/${d.id}/done`, {
    items,
    receivedByName: 'Sarah Thompson',
    fromLocationId: locations.find((l) => l.name === 'Showroom')!.id,
  });
  return sale.id;
}

async function approveAndComplete(page: Page, button: RegExp) {
  await page
    .getByLabel('Approved by (Manager / Owner)')
    .selectOption({ label: 'Maria S. (Manager)' });
  await page.getByLabel('PIN', { exact: true }).fill(MARIA.pin);
  const pdf = page
    .context()
    .waitForEvent('response', (r) =>
      /\/api\/documents\/credit-note\/[0-9a-f-]+\.pdf$/.test(r.url()),
    );
  await page.getByRole('button', { name: button }).click();
  const res = await pdf;
  expect(res.headers()['content-type']).toBe('application/pdf');
  for (const p of page.context().pages()) if (p !== page) await p.close();
}

test('07-2/5. return the Oslo table (329.81 to store credit), then the rest → credited = invoice', async ({
  page,
}) => {
  const id = await finishedSale([{ code: 'MIL-3-GRY' }, { code: 'OSL-CT-WAL', pct: '10' }]);
  await signIn(page, AYESHA);
  await page.goto(`/sales/invoices/${id}`);
  await page.getByRole('link', { name: 'Return or exchange items' }).click();
  await expect(page.getByRole('heading', { name: 'Returns & Exchanges' })).toBeVisible();
  await page.getByLabel('Return qty Oslo Coffee Table', { exact: false }).fill('1');
  await expect(page.getByTestId('return-total')).toHaveText('$329.81');
  await page.getByRole('button', { name: /^Store credit/ }).click();
  await approveAndComplete(page, /Complete return & print credit note/);
  await expect(page.getByTestId('return-done')).toContainText(
    "$329.81 was added to the customer's store credit.",
  );

  await page.getByRole('button', { name: 'Another return' }).click();
  await page.goto(`/returns?invoice=${id}`);
  await page.getByLabel('Return qty Milano Sofa', { exact: false }).fill('1');
  await expect(page.getByTestId('return-total')).toHaveText('$1,363.95');
  await page.getByRole('button', { name: /^Card \(original payment\)/ }).click();
  await approveAndComplete(page, /Complete return & print credit note/);
  await expect(page.getByTestId('return-done')).toContainText('Give back $1,363.95 by Card.');
  const inv = await get<{ totals: { total: string; amountCredited: string } }>(
    `/api/invoices/${id}`,
  );
  expect(inv.totals.amountCredited).toBe(inv.totals.total);

  // The customer profile shows the store credit and its history.
  const sarah = (await get<{ id: string }[]>('/api/customers?search=Sarah'))[0]!;
  const profile = await get<{ storeCredit: string }>(`/api/customers/${sarah.id}`);
  await page.goto(`/customers?id=${sarah.id}`);
  await expect(page.getByTestId('customer-credit')).toContainText(
    profile.storeCredit.split('.')[1]!,
  );
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByTestId('store-credit-history')).toContainText('$329.81');
});

test('07-3. exchange Oslo Walnut for Oslo Oak → customer pays 68.14', async ({ page }) => {
  const id = await finishedSale([{ code: 'OSL-CT-WAL', pct: '10' }]);
  await signIn(page, AYESHA);
  await page.goto(`/returns?invoice=${id}`);
  await page.getByLabel('Return qty Oslo Coffee Table', { exact: false }).fill('1');
  await page.getByRole('button', { name: /^Exchange for another item/ }).click();
  await page.getByLabel(/search new product/).fill('Oak');
  await page
    .getByRole('listitem')
    .filter({ hasText: 'OSL-CT-OAK' })
    .getByRole('button', { name: 'Add' })
    .click();
  await expect(page.getByTestId('exchange-diff')).toHaveText('$68.14');
  await approveAndComplete(page, /Complete exchange \(customer pays \$68\.14\)/);
  await expect(page.getByTestId('return-done')).toContainText('The customer pays $68.14.');
  await page.getByRole('button', { name: 'Take payment' }).click();
  await expect(page.getByTestId('pay-balance')).toHaveText('$68.14');
});
