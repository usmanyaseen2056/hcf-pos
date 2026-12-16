import { expect, request, test, type APIRequestContext } from '@playwright/test';
import { OWNER, shopDate, signIn } from './helpers.js';

/**
 * Owner request 2026-12-16, in the browser:
 *  1. Dashboard → Deliveries box: today's pickup is listed with its counts; the customer's name
 *     opens Deliveries on that day; "Open Deliveries →" opens the Deliveries section.
 *  2. Customers list: an Address column in place of Type, and search by address.
 */
test.describe.configure({ mode: 'serial' });

const H = { 'X-HCF-Request': '1' };
let api: APIRequestContext;

async function call<T>(method: 'get' | 'post', url: string, data?: object): Promise<T> {
  const r = await api[method](url, { headers: H, data });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as T;
}

test.beforeAll(async () => {
  api = await request.newContext({ baseURL: 'http://localhost:5174' });
  await call('post', '/api/auth/sign-in', { username: 'owner', password: 'owner123' });
});
test.afterAll(async () => {
  await api.dispose();
});

test('1. Dashboard Deliveries box: today’s pickup, counts and the buttons', async ({ page }) => {
  const today = shopDate(new Date(), 'America/Edmonton');
  const catalog = await call<{ code?: string; skuId?: string }[]>('get', '/api/sales/catalog');
  const cushion = catalog.find((c) => c.code === 'ACC-CS-GLD')!.skuId!;
  const nadia = await call<{ id: string }>('post', '/api/customers', {
    firstName: 'Nadia',
    lastName: 'Board',
    phone: '(403) 555-7301',
    type: 'REGULAR',
  });
  const showroom = (
    await call<{ id: string; name: string }[]>('get', '/api/inventory/locations')
  ).find((l) => l.name === 'Showroom')!;
  const owner = (
    await call<{ id: string; fullName: string }[]>(
      'get',
      '/api/approvals/approvers?for=STOCK_MANAGE',
    )
  ).find((a) => a.fullName === 'Owner')!;
  await call('post', '/api/inventory/adjustments', {
    skuId: cushion,
    locationId: showroom.id,
    type: 'ADD',
    quantity: 1,
    reason: 'Count correction',
    note: 'Browser test: dashboard deliveries',
    approverId: owner.id,
    pin: '1234',
  });
  const sale = await call<{ id: string; total: string }>('post', '/api/sales', {
    customerId: nadia.id,
    lines: [{ kind: 'ITEM', skuId: cushion, quantity: 1, discount: null, fulfilment: 'PICKUP' }],
    billDiscount: null,
    deliveryCharge: '0',
  });
  const invoice = await call<{ lines: { components: { id: string }[] }[] }>(
    'get',
    `/api/invoices/${sale.id}`,
  );
  await call('post', `/api/invoices/${sale.id}/deliveries`, {
    type: 'PICKUP',
    date: today,
    items: [{ componentId: invoice.lines[0]!.components[0]!.id, quantity: 1 }],
  });

  await signIn(page, OWNER);
  const box = page.getByTestId('dash-deliveries');
  await expect(box.getByRole('heading', { name: 'Deliveries' })).toBeVisible();
  await expect(box.getByTestId('dash-delivery-counts')).toContainText('Today, still to go:');
  await expect(box.getByTestId('dash-delivery-counts')).toContainText('Not scheduled yet:');
  const row = box
    .getByTestId('dash-delivery-list')
    .getByRole('listitem')
    .filter({ hasText: 'Nadia Board' });
  await expect(row).toContainText('Pickup · no time set');
  await expect(row).toContainText(`Collect $${sale.total}`); // not paid yet
  await page.screenshot({ path: 'test-results/dashboard-deliveries.png', fullPage: true });

  await row.getByRole('link', { name: /Nadia Board/ }).click();
  await expect(page).toHaveURL(new RegExp(`/deliveries\\?day=${today}$`));
  await expect(page.getByText('Nadia Board').first()).toBeVisible();

  await page.goto('/');
  await page.getByTestId('dash-open-deliveries').click();
  await expect(page).toHaveURL(/\/deliveries$/);
});

test('2. Customers list: Address column in place of Type; search by address', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/customers');
  const table = page.getByRole('table');
  await expect(table.getByRole('columnheader', { name: 'Address' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Type' })).toHaveCount(0);
  const sarah = table.getByRole('row').filter({ hasText: 'Sarah Thompson' });
  await expect(sarah.getByTestId('customer-address')).toContainText('45 Example Street SW');
  const nadia = table.getByRole('row').filter({ hasText: 'Nadia Board' });
  await expect(nadia.getByTestId('customer-address')).toHaveText('—');
  await page.screenshot({ path: 'test-results/customers-address.png', fullPage: true });

  const search = page.getByRole('searchbox', { name: 'Search by name, phone, email or address' });
  await search.fill('example street');
  await expect(table.getByRole('row').filter({ hasText: 'Sarah Thompson' })).toBeVisible();
  await expect(table.getByRole('row').filter({ hasText: 'Nadia Board' })).toHaveCount(0);
  await search.fill('t2x0a1');
  await expect(table.getByRole('row').filter({ hasText: 'Sarah Thompson' })).toBeVisible();
});

test('3. No customer type or credit limit on screen; a saved Credit customer keeps them', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await page.goto('/customers');
  await page.getByRole('button', { name: 'Priya Sharma', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible();
  await expect(page.getByLabel('Customer type')).toHaveCount(0);
  await expect(page.getByLabel('Credit limit')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: /saved/i })).toBeVisible();
  const [priya] = await call<{ id: string }[]>('get', '/api/customers?search=Priya');
  const profile = await call<{ type: string; creditLimit: string | null }>(
    'get',
    `/api/customers/${priya!.id}`,
  );
  expect(profile).toMatchObject({ type: 'CREDIT', creditLimit: '2000.00' });

  await page.goto('/pos');
  await page.getByRole('button', { name: 'Choose customer' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add new customer' }).click();
  await expect(dialog.getByRole('group', { name: 'Customer type' })).toHaveCount(0);
});
