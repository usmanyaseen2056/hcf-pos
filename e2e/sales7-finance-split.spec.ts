import { expect, request, test, type APIRequestContext, type Page } from '@playwright/test';
import { AYESHA, OWNER, openSettingsTab, signIn, signInHere, signOut } from './helpers.js';

/**
 * Client changes (owner approved, 2026-12-11), in the browser:
 *  1. Customer search "M": first OR last name starting with M, A→Z.
 *  3. No walk-in: Confirm waits for a customer; the server refuses a sale without one.
 *  4. Split payment: $210.00 = $100.00 cash + $110.00 card, one confirm, one receipt.
 *  5. Finance: Finance + Card; "Finance to collect" → Mark received; a finance sale cannot be
 *     returned — only the Owner (PIN) may allow store credit.
 * (Estimate → invoice is in sales.spec, test 06-1.) Runs after the other sales files; no invoice
 * number is assumed here.
 */
test.describe.configure({ mode: 'serial' });

const id = (page: Page, testId: string) => page.getByTestId(testId);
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

let cushionSku = '';
let sarahId = '';
let ownerId = '';

test.beforeAll(async () => {
  api = await request.newContext({ baseURL: 'http://localhost:5174' });
  const r = await api.post('/api/auth/sign-in', {
    headers: H,
    data: { username: 'owner', password: 'owner123' },
  });
  expect(r.ok()).toBe(true);
  const catalog =
    await get<{ kind: string; code?: string; skuId?: string }[]>('/api/sales/catalog');
  cushionSku = catalog.find((t) => t.code === 'ACC-CS-GLD')!.skuId!;
  sarahId = (await get<{ id: string }[]>('/api/customers?search=Sarah'))[0]!.id;
  ownerId = (
    await get<{ id: string; fullName: string }[]>('/api/approvals/approvers?for=STOCK_MANAGE')
  ).find((a) => a.fullName === 'Owner')!.id;
  // Enough cushion sets in the Showroom for the sales below, whatever the earlier files sold.
  const showroom = (await get<{ id: string; name: string }[]>('/api/inventory/locations')).find(
    (l) => l.name === 'Showroom',
  )!;
  await post('/api/inventory/adjustments', {
    skuId: cushionSku,
    locationId: showroom.id,
    type: 'ADD',
    quantity: 5,
    reason: 'Count correction',
    note: 'Browser test: finance and split',
    approverId: ownerId,
    pin: '1234',
  });
  // Customers for the "M" search: one by first name, one by last name, one with M inside only.
  for (const [firstName, lastName, phone] of [
    ['Mina', 'Zaheer', '(403) 555-7101'],
    ['Aaron', 'Morrow', '(403) 555-7102'],
    ['Tom', 'Amason', '(403) 555-7103'],
  ] as const)
    await post('/api/customers', { firstName, lastName, phone, type: 'REGULAR' });
});
test.afterAll(async () => {
  await api.dispose();
});

/** A sale for Sarah made through the API: Cushion 45.99 (+ delivery) → total. */
async function cushionSale(fulfilment: 'DELIVERY' | 'PICKUP', deliveryCharge: string) {
  return post<{ id: string; total: string }>('/api/sales', {
    customerId: sarahId,
    lines: [{ kind: 'ITEM', skuId: cushionSku, quantity: 1, discount: null, fulfilment }],
    billDiscount: null,
    deliveryCharge,
  });
}

test('1. search "M": first or last name starting with M, A→Z', async ({ page }) => {
  await signIn(page, AYESHA);
  await page.goto('/pos');
  await page.getByRole('button', { name: /^(Choose customer|Change \/ New)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Search customers').fill('M');
  const names = dialog.locator('button.choice .strong');
  await expect(names.filter({ hasText: 'Aaron Morrow' })).toBeVisible();
  const list = await names.allTextContents();
  // Every name has a word starting with M; "Tom Amason" (m inside only) is not there.
  for (const n of list) expect(n, n).toMatch(/(^|\s)m/i);
  expect(list).not.toContain('Tom Amason');
  expect(list).toContain('Mina Zaheer');
  expect(list).toContain('Mark Lee');
  // A→Z by first name.
  const sorted = [...list].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  expect(list).toEqual(sorted);
  // The old walk-in record never shows.
  await dialog.getByLabel('Search customers').fill('Walk');
  await expect(dialog.getByText('No customer found.')).toBeVisible();
});

test('3. no customer → Confirm stays off; the server refuses a sale without one', async ({
  page,
}) => {
  await signIn(page, AYESHA);
  await page.goto('/pos');
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.getByRole('button', { name: 'Accent Cushion Set Gold', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Confirm sale & take payment' })).toBeDisabled();
  await expect(id(page, 'pos-estimate')).toBeDisabled();
  await expect(id(page, 'pos-needs-customer')).toBeVisible();
  const r = await api.post('/api/sales', {
    headers: H,
    data: {
      customerId: null,
      lines: [
        { kind: 'ITEM', skuId: cushionSku, quantity: 1, discount: null, fulfilment: 'PICKUP' },
      ],
      billDiscount: null,
      deliveryCharge: '0',
    },
  });
  expect(r.ok()).toBe(false);
  // Refused at the door: no customer id → "Choose the customer".
  expect(r.status()).toBe(400);
  expect(await r.text()).toContain('Choose the customer');
  await page.getByRole('button', { name: 'Clear' }).click();
});

test('4. split $210.00 = $100.00 cash + $110.00 card → paid; the invoice is printed', async ({
  page,
}) => {
  const sale = await cushionSale('DELIVERY', '154.01');
  expect(sale.total).toBe('210.00');
  await signIn(page, AYESHA);
  await page.goto(`/sales/invoices/${sale.id}/pay`);
  await expect(id(page, 'pay-balance')).toHaveText('$210.00');
  await expect(id(page, 'pay-already')).toHaveCount(0); // nothing paid yet → no "Already paid"
  await id(page, 'pay-split').click();
  await page.getByLabel('Payment 1 method').selectOption('CASH');
  await page.getByLabel('Payment 1 amount').fill('100');
  await page.getByLabel('Payment 2 method').selectOption('CARD');
  await page.getByLabel('Payment 2 amount').fill('50');
  await expect(id(page, 'pay-remaining')).toHaveText('$60.00');
  await page.getByLabel('Payment 2 amount').fill('110');
  await expect(id(page, 'pay-remaining')).toHaveText('$0.00');
  const pdf = page
    .context()
    // Client 2026-12-12: "Confirm & print" prints the invoice (with both payments), not a receipt.
    .waitForEvent('response', (r) => /\/api\/documents\/invoice\/[0-9a-f-]+\.pdf$/.test(r.url()));
  await id(page, 'pay-confirm').click();
  expect((await pdf).headers()['content-type']).toBe('application/pdf');
  for (const p of page.context().pages()) if (p !== page) await p.close();
  await expect(id(page, 'invoice-balance')).toHaveText('$0.00');
  const inv = await get<{ payments: { methodCode: string; amount: string }[] }>(
    `/api/invoices/${sale.id}`,
  );
  expect(inv.payments.map((p) => [p.methodCode, p.amount]).sort()).toEqual([
    ['CARD', '110.00'],
    ['CASH', '100.00'],
  ]);
});

test('4b. reviewer: $2,569.83 = card 2,000 + cash 569.83 → "Cash due $569.85", paid, rounding +0.02', async ({
  page,
}) => {
  const sale = await cushionSale('DELIVERY', '2401.47'); // 45.99 + 2,401.47 = 2,447.46 + GST
  expect(sale.total).toBe('2569.83');
  await signIn(page, AYESHA);
  await page.goto(`/sales/invoices/${sale.id}/pay`);
  await id(page, 'pay-split').click();
  await page.getByLabel('Payment 1 method').selectOption('CARD');
  await page.getByLabel('Payment 1 amount').fill('2000');
  await expect(id(page, 'pay-remaining')).toHaveText('$569.83');
  await page.getByLabel('Payment 2 method').selectOption('CASH');
  await page.getByLabel('Payment 2 amount').fill('569.83');
  await expect(id(page, 'split-cash-due')).toHaveText('Cash due $569.85 (rounded to 5¢)');
  await expect(id(page, 'split-problem')).toHaveCount(0);
  await expect(id(page, 'pay-remaining')).toHaveText('$0.00');
  await id(page, 'pay-confirm').click();
  await expect(id(page, 'invoice-balance')).toHaveText('$0.00');
  for (const p of page.context().pages()) if (p !== page) await p.close();
});

let financeInvoice = '';

test('5a. Owner adds a finance company in Settings', async ({ page }) => {
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Finance companies');
  await page.getByRole('button', { name: '+ Add finance company' }).click();
  await page.getByLabel('Company name').fill('E2E Finance Co');
  await page.getByLabel('Phone').fill('(403) 555-0399');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'E2E Finance Co' })).toContainText('Active');
});

test('5b. Finance $40.00 + Card $8.29 → paid; Finance to collect → Mark received', async ({
  page,
}) => {
  const sale = await cushionSale('PICKUP', '0');
  expect(sale.total).toBe('48.29');
  financeInvoice = sale.id;
  await signIn(page, AYESHA);
  await page.goto(`/sales/invoices/${sale.id}/pay`);
  await id(page, 'pay-split').click();
  await page.getByLabel('Payment 1 method').selectOption('FINANCE');
  await page.getByLabel('Payment 1 amount').fill('40');
  await page.getByLabel('Payment 1 finance company').selectOption({ label: 'E2E Finance Co' });
  await page.getByLabel('Payment 1 reference').fill('APP-7781');
  await page.getByLabel('Payment 2 method').selectOption('CARD');
  await page.getByLabel('Payment 2 amount').fill('8.29');
  await expect(id(page, 'pay-remaining')).toHaveText('$0.00');
  await id(page, 'pay-take-now').check(); // the customer takes the cushions home
  await id(page, 'pay-confirm').click();
  for (const p of page.context().pages()) if (p !== page) await p.close();
  await expect(id(page, 'invoice-balance')).toHaveText('$0.00');
  await expect(page.getByText(/Finance \(E2E Finance Co\)/)).toBeVisible();

  // The Owner: dashboard card, then Sales & Invoices → Finance to collect → Mark received.
  await signOut(page);
  await signInHere(page, OWNER);
  await page.goto('/owner');
  await expect(id(page, 'owner-finance')).not.toHaveText('$0.00');
  // Dashboard: the methods shown add up to "Payments collected" (reviewer 2026-12-12).
  await page.goto('/');
  const parts = id(page, 'dash-payments-breakdown');
  await expect(parts).toContainText('Finance $');
  const cents = (text: string) =>
    [...text.matchAll(/\$([\d,]+)\.(\d\d)/g)].reduce(
      (t, m) => t + Number(m[1]!.replace(/,/g, '') + m[2]!),
      0,
    );
  expect(cents((await parts.textContent())!)).toBe(
    cents((await id(page, 'dash-payments').textContent())!),
  );
  await page.goto('/sales');
  await page.getByRole('link', { name: 'Finance to collect' }).click();
  const row = page.getByRole('row').filter({ hasText: 'E2E Finance Co' });
  await expect(row).toContainText('$40.00');
  await expect(row).toContainText('APP-7781');
  await row.getByRole('button', { name: 'Mark received' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark received' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'APP-7781' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Received', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'APP-7781' })).toContainText('Owner');
});

test('5c. finance sale: no returns; a Manager is refused; the Owner allows store credit only', async ({
  page,
}) => {
  const detail = await get<{ lines: { components: { id: string; quantity: number }[] }[] }>(
    `/api/invoices/${financeInvoice}`,
  );
  const componentId = detail.lines[0]!.components[0]!.id;
  const showroom = (await get<{ id: string; name: string }[]>('/api/inventory/locations')).find(
    (l) => l.name === 'Showroom',
  )!;

  // The server: a Manager's approval is refused, whatever the screen shows.
  const maria = (
    await get<{ id: string; fullName: string }[]>('/api/approvals/approvers?for=RETURNS')
  ).find((a) => a.fullName === 'Maria S.')!;
  const { token } = await post<{ token: string }>('/api/approvals', {
    approverId: maria.id,
    pin: '2468',
    action: 'RETURN',
    details: { invoice: financeInvoice },
  });
  const refused = await api.post('/api/returns', {
    headers: H,
    data: {
      invoiceId: financeInvoice,
      items: [{ componentId, quantity: 1, condition: 'SELLABLE', locationId: showroom.id }],
      reason: 'Changed mind',
      note: null,
      refundDelivery: false,
      approvalToken: token,
      overrideReason: null,
      refundMethod: 'STORE_CREDIT',
    },
  });
  expect(refused.status()).toBe(403);
  expect(((await refused.json()) as { code: string }).code).toBe('FINANCE_NO_RETURNS');

  // The screen: "Finance sale — no returns"; only the Owner can approve; store credit only.
  await signIn(page, AYESHA);
  await page.goto(`/returns?invoice=${financeInvoice}`);
  await expect(id(page, 'finance-no-returns')).toContainText('Finance sale — no returns');
  await page.getByLabel('Return qty Accent Cushion Set', { exact: false }).fill('1');
  await expect(page.getByRole('button', { name: /^Card \(original payment\)/ })).toHaveCount(0);
  const approver = page.getByLabel('Approved by (Owner only)');
  await expect(approver.locator('option')).toHaveText(['Choose…', /^Owner/]);
  await approver.selectOption({ index: 1 });
  await page.getByLabel('PIN', { exact: true }).fill('1234');
  await page.getByRole('button', { name: /Complete return & print credit note/ }).click();
  for (const p of page.context().pages()) if (p !== page) await p.close();
  await expect(id(page, 'return-done')).toContainText("was added to the customer's store credit");
});

test('7. Take payment: one amount row; Store credit only with a balance; + Add finance company (Owner / Manager only)', async ({
  page,
}) => {
  // A customer without store credit (Mina Zaheer, added above).
  const mina = (await get<{ id: string }[]>('/api/customers?search=Mina'))[0]!.id;
  const sale = await post<{ id: string }>('/api/sales', {
    customerId: mina,
    lines: [{ kind: 'ITEM', skuId: cushionSku, quantity: 1, discount: null, fulfilment: 'PICKUP' }],
    billDiscount: null,
    deliveryCharge: '0',
  });
  await signIn(page, AYESHA);
  await page.goto(`/sales/invoices/${sale.id}/pay`);
  // Full amount | Part payment | Split (2 methods) — Advance and Custom are one "Part payment".
  await expect(page.getByRole('group', { name: 'How much' }).getByRole('button')).toHaveText([
    'Full amount',
    'Part payment',
    'Split (2 methods)',
  ]);
  await expect(id(page, 'pay-method-STORE_CREDIT')).toHaveCount(0);
  await id(page, 'pay-mode-PART').click();
  await expect(page.getByLabel('Part payment amount')).toBeVisible();
  await id(page, 'pay-method-FINANCE').click();
  await expect(id(page, 'pay-help')).toHaveText(
    'Finance pays the shop later — see Finance to collect.',
  );
  // A cashier cannot add a finance company: no button, and the server refuses.
  await expect(id(page, 'pay-add-finance-company')).toHaveCount(0);
  const refused = await page.request.post('/api/settings/finance-companies', {
    headers: H,
    data: { name: 'Not allowed Finance', phone: null, notes: null, isActive: true },
  });
  expect(refused.status()).toBe(403);
  await id(page, 'pay-split').click();
  await expect(id(page, 'pay-split')).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByLabel('Payment 1 method').locator('option[value="STORE_CREDIT"]'),
  ).toHaveCount(0);
  await signOut(page);

  // The Owner: "+ Add finance company" next to the list; the new company is chosen at once.
  await signIn(page, OWNER);
  await page.goto(`/sales/invoices/${sale.id}/pay`);
  await id(page, 'pay-method-FINANCE').click();
  await id(page, 'pay-add-finance-company').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Company name').fill('Quick Finance Ltd');
  await dialog.getByRole('button', { name: 'Add company' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel('Finance company')).toHaveValue(/[0-9a-f-]{36}/);
  await expect(page.getByLabel('Finance company').locator('option:checked')).toHaveText(
    'Quick Finance Ltd',
  );

  // Store credit shows when the customer has some (Sarah, after the finance return above).
  const sarah = await get<{ storeCredit: string }>(`/api/customers/${sarahId}`);
  expect(Number(sarah.storeCredit)).toBeGreaterThan(0);
  const credited = await cushionSale('PICKUP', '0');
  await page.goto(`/sales/invoices/${credited.id}/pay`);
  await expect(id(page, 'pay-method-STORE_CREDIT')).toBeVisible();
});

test('8. cancel an order paid by card + cash: the split is shown first, each goes back the same way', async ({
  page,
}) => {
  // 45.99 + delivery 154.04 + GST = 210.03: card 110.00, cash pays the 100.03 left.
  const sale = await cushionSale('DELIVERY', '154.04');
  expect(sale.total).toBe('210.03');
  await post(`/api/invoices/${sale.id}/payments/split`, {
    rows: [
      { method: 'CARD', amount: '110.00' },
      { method: 'CASH', amount: '100.05' },
    ],
  });
  await signIn(page, OWNER);
  await page.goto(`/sales/invoices/${sale.id}`);
  await page.getByRole('button', { name: 'Cancel order' }).click();
  const dialog = page.getByRole('dialog');
  const split = dialog.getByTestId('cancel-split').getByRole('listitem');
  const sameWay = ['$110.00 back by card', '$100.05 back by cash ($100.03 paid, rounded to 5¢)'];
  await expect(split).toHaveText(sameWay);
  // "All to store credit" is the Owner's choice: only the Owner can approve it.
  await dialog.getByRole('button', { name: /^All to store credit/ }).click();
  await expect(split).toHaveText(['$210.03 to store credit']);
  await expect(dialog.getByLabel('Approved by (Owner only)').locator('option')).toHaveText([
    'Choose…',
    /^Owner/,
  ]);
  await dialog.getByRole('button', { name: /^Back the way it was paid/ }).click();
  await expect(split).toHaveText(sameWay);
  await dialog.getByLabel('Approved by').selectOption({ label: 'Maria S. (Manager)' });
  await dialog.getByLabel('Manager / Owner PIN').fill('2468');
  await dialog.getByRole('button', { name: 'Cancel order' }).click();
  await expect(id(page, 'invoice-status')).toContainText('Cancelled');
  await expect(page.getByText('$110.00 to card').first()).toBeVisible();
  await expect(page.getByText('$100.05 to cash').first()).toBeVisible();
});

test('9. cancel a finance + card order: Owner only, everything to store credit', async ({
  page,
}) => {
  const sale = await cushionSale('DELIVERY', '154.04');
  const companies = await get<{ id: string }[]>('/api/settings/finance-companies');
  await post(`/api/invoices/${sale.id}/payments/split`, {
    rows: [
      { method: 'FINANCE', amount: '150.00', financeCompanyId: companies[0]!.id },
      { method: 'CARD', amount: '60.03' },
    ],
  });
  await signIn(page, OWNER);
  await page.goto(`/sales/invoices/${sale.id}`);
  await page.getByRole('button', { name: 'Cancel order' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('cancel-finance')).toContainText(
    "all the money paid goes to the customer's store credit",
  );
  await expect(dialog.getByTestId('cancel-split').getByRole('listitem')).toHaveText([
    '$210.03 to store credit',
  ]);
  await expect(dialog.getByRole('button', { name: /^Back the way it was paid/ })).toHaveCount(0);
  const approver = dialog.getByLabel('Approved by (Owner only)');
  await expect(approver.locator('option')).toHaveText(['Choose…', /^Owner/]);
  await approver.selectOption({ index: 1 });
  await dialog.getByLabel('Manager / Owner PIN').fill('1234');
  await dialog.getByRole('button', { name: 'Cancel order' }).click();
  await expect(id(page, 'invoice-status')).toContainText('Cancelled');
  await expect(page.getByText('$210.03 to store credit').first()).toBeVisible();
});
