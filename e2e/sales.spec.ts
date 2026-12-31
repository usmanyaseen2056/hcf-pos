import { expect, test, type Page } from '@playwright/test';
import { addDays, AYESHA, MARIA, mainMenu, OWNER, shopDate, signIn, signOut } from './helpers.js';

/**
 * Phases 05 and 06 — the owner's checklists, clicked through as a person would
 * (own database hcf_pos_e2e; see apps/api/test/support/e2e-stack.ts).
 */
test.describe.configure({ mode: 'serial' });

/** Save a printed document for the owner's review (SCREENSHOT_DIR only). */
async function savePdf(page: Page, kind: string, id: string, name: string) {
  const dir = process.env.SCREENSHOT_DIR;
  if (!dir) return;
  const res = await page.request.get(`/api/documents/${kind}/${id}.pdf`);
  const { writeFile } = await import('node:fs/promises');
  await writeFile(`${dir}/${name}.pdf`, await res.body());
}

async function snap(page: Page, name: string, full = false) {
  const dir = process.env.SCREENSHOT_DIR;
  if (!dir) return;
  if (full) {
    const height = await page.locator('.content').evaluate((el) => el.scrollHeight);
    const size = page.viewportSize();
    await page.setViewportSize({ width: 1440, height });
    await page.screenshot({ path: `${dir}/${name}.png` });
    if (size) await page.setViewportSize(size);
  } else await page.screenshot({ path: `${dir}/${name}.png` });
}

const openPos = async (page: Page) => {
  await mainMenu(page).getByRole('link', { name: 'POS (New Sale)' }).click();
  await expect(page.getByRole('heading', { name: 'Current sale' })).toBeVisible();
};
const tile = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const line = (page: Page, name: string) => page.getByLabel(`Line ${name}`, { exact: true });

async function chooseCustomer(page: Page, name: string) {
  await page.getByRole('button', { name: /^(Choose customer|Change \/ New)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Search customers').fill(name.split(' ')[0]!);
  await dialog.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByTestId('sale-customer')).toHaveText(name);
}

/** Tap the line's name: only the selected line shows − / +, Discount and Pieces. */
const select = (page: Page, name: string) =>
  line(page, name).getByRole('button', { name, exact: true }).click();

/** The sale's delivery pop-up: charge (and date), then "Save delivery". */
async function delivery(page: Page, charge: string) {
  await page
    .getByRole('group', { name: 'Fulfilment' })
    .getByRole('button', { name: 'Delivery…' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Delivery details' });
  await dialog.getByLabel('Delivery charge').fill(charge);
  await dialog.getByRole('button', { name: 'Save delivery' }).click();
  await expect(dialog).toHaveCount(0);
}

async function discount(page: Page, item: string, pct: string) {
  await select(page, item);
  await line(page, item).getByRole('button', { name: 'Discount', exact: true }).click();
  const dialog = page.getByRole('dialog');
  // Client 2026-12-31: Amount ($) first and chosen; no "No discount" button.
  const types = dialog.getByRole('group', { name: 'Discount type' }).getByRole('button');
  await expect(types).toHaveText(['Amount ($)', 'Percent (%)']);
  await expect(types.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('button', { name: 'No discount' })).toHaveCount(0);
  await types.nth(1).click();
  await dialog.getByLabel('Discount', { exact: true }).fill(pct);
  await dialog.getByRole('button', { name: 'Apply discount' }).click();
}

/** The receipt / invoice PDF opens in a new tab (headless Chrome downloads it, so check the PDF itself). */
async function expectPdfTab(page: Page, click: () => Promise<void>, kind = '[\\w-]+') {
  const pdf = page
    .context()
    .waitForEvent('response', (r) =>
      new RegExp(`/api/documents/${kind}/[0-9a-f-]+\\.pdf$`).test(r.url()),
    );
  await click();
  const res = await pdf;
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toBe('application/pdf');
  for (const p of page.context().pages()) if (p !== page) await p.close();
}

let invoice184 = '';

test('05-1/2. Milano + Oslo 10% + $79 delivery → 1,776.71; $500 by card → balance 1,276.71', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, AYESHA);
  await openPos(page);
  await chooseCustomer(page, 'Sarah Thompson');
  await tile(page, 'Milano Sofa 3-Seater Grey').click();
  await tile(page, 'Oslo Coffee Table Walnut').click();
  await discount(page, 'Oslo Coffee Table', '10');
  // A set discount: "Remove discount" is offered; Cancel changes nothing.
  await line(page, 'Oslo Coffee Table')
    .getByRole('button', { name: 'Discount', exact: true })
    .click();
  const again = page.getByRole('dialog');
  await expect(again.getByRole('button', { name: 'Percent (%)' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(again.getByLabel('Discount', { exact: true })).toHaveValue('10');
  await expect(again.getByRole('button', { name: 'Remove discount' })).toBeVisible();
  await again.getByRole('button', { name: 'Cancel' }).click();
  await expect(again).toHaveCount(0);
  // One delivery per sale (client request 2): one Fulfilment choice for the whole sale.
  await expect(page.getByRole('group', { name: 'Fulfilment' })).toHaveCount(1);
  await delivery(page, '79');
  await expect(page.getByTestId('sale-delivery')).toHaveText('$79.00');
  await expect(page.getByTestId('sale-subtotal')).toHaveText('$1,692.10');
  await expect(page.getByTestId('sale-gst')).toHaveText('$84.61');
  await expect(page.getByTestId('sale-total')).toHaveText('$1,776.71');
  await expect(page.getByTestId('sale-profit')).toHaveCount(0); // a cashier never sees profit
  await snap(page, 'pos-cashier');
  await page.getByRole('button', { name: 'Confirm & take payment' }).click();

  await expect(page.getByText('Invoice #184 · Sarah Thompson')).toBeVisible();
  invoice184 = page.url().split('/sales/invoices/')[1]!.split('/')[0]!;
  await page
    .getByRole('group', { name: 'Payment method' })
    .getByRole('button', { name: /^Card/ })
    .click();
  await page
    .getByRole('group', { name: 'How much' })
    .getByRole('button', { name: 'Part payment' })
    .click();
  await page.getByLabel('Part payment amount').fill('500');
  await page.getByLabel('Card reference (optional)').fill('AUTH 004521');
  await expect(page.getByTestId('pay-remaining')).toHaveText('$1,276.71');
  await snap(page, 'payment');
  // Client 2026-12-12: "Confirm & print" prints the INVOICE, not the payment receipt.
  await expectPdfTab(
    page,
    () => page.getByRole('button', { name: 'Confirm & print invoice' }).click(),
    'invoice',
  );
  await expect(page.getByTestId('invoice-balance')).toHaveText('$1,276.71');
  await expect(page.getByText(/Payment saved — receipt R-312/)).toBeVisible();
  await snap(page, 'invoice-184', true);
  await savePdf(page, 'invoice', invoice184, 'invoice-184');
  // The payment receipt is only in the invoice's buttons; the 80 mm option is off by default.
  await expect(page.getByRole('button', { name: 'Payment receipt' })).toBeVisible();
  await expect(page.getByRole('button', { name: '80 mm receipt' })).toHaveCount(0);
  await expect(page.getByTestId('invoice-payment-due')).toContainText('payment due on receipt');
  await savePdf(page, 'thermal', invoice184, 'thermal-184');
});

test('05-3. Modern Sofa Set without the sofa → 1,989.46, one set line with Loveseat and Chair', async ({
  page,
}) => {
  await signIn(page, AYESHA);
  await openPos(page);
  await page.getByRole('button', { name: 'Clear' }).click();
  await tile(page, 'Modern Sofa Set Grey').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Remove Modern Sofa' }).click();
  await expect(dialog.getByTestId('set-price')).toHaveText('$1,989.46');
  await snap(page, 'set-builder');
  await dialog.getByRole('button', { name: 'Add to sale' }).click();
  await expect(line(page, 'Modern Sofa Set')).toContainText('without Modern Sofa');
  await expect(line(page, 'Modern Sofa Set')).toContainText('$1,989.46');
  await chooseCustomer(page, 'Sarah Thompson');
  await page.getByRole('button', { name: 'Confirm & take payment' }).click();
  await expect(page.getByText(/Invoice #185/)).toBeVisible();
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page.getByRole('table', { name: 'Items' })).toContainText(
    '1 × Modern Loveseat (MOD-LOV-GRY) · 1 × Modern Chair (MOD-CHR-GRY)',
  );
});

test('05-4. a cashier gives 20% off → PIN; Maria approves; the activity log shows it', async ({
  page,
}) => {
  await signIn(page, AYESHA);
  await openPos(page);
  await page.getByRole('button', { name: 'Clear' }).click();
  await chooseCustomer(page, 'Sarah Thompson');
  await tile(page, 'Oslo Coffee Table Walnut').click();
  await discount(page, 'Oslo Coffee Table', '20');
  await expect(
    page.getByText(/A Manager or Owner PIN is needed: more discount than your limit/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Enter PIN' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Approved by').selectOption({ label: 'Maria S. (Manager)' });
  await dialog.getByLabel('PIN').fill(MARIA.pin);
  await snap(page, 'discount-approval');
  await dialog.getByRole('button', { name: 'Approve discount' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Approved by Maria S.' })).toBeVisible();
  // The line's red "PIN needed" note is gone once approved (owner testing B4).
  await expect(page.getByTestId('line-check')).toHaveText('Approved by Maria S.');
  await page.getByRole('button', { name: 'Confirm & take payment' }).click();
  await expect(page.getByText(/Invoice #186/)).toBeVisible();
  await signOut(page);
  await signIn(page, OWNER);
  await page.goto('/settings/activity');
  await expect(page.getByRole('table', { name: 'Activity log' })).toContainText('Approval');
});

test('05-5. cash sale of 361.19 → cash due 361.20, tendered 380 → change 18.80', async ({
  page,
}) => {
  await signIn(page, AYESHA);
  await openPos(page);
  await page.getByRole('button', { name: 'Clear' }).click();
  await chooseCustomer(page, 'Mark Lee');
  await tile(page, 'Aria Dining Chair Beige').click();
  await tile(page, 'Aria Dining Chair Beige').click();
  await tile(page, 'Accent Cushion Set Gold').click();
  await expect(page.getByTestId('sale-total')).toHaveText('$361.19');
  await page.getByRole('button', { name: 'Confirm & take payment' }).click();
  await page
    .getByRole('group', { name: 'Payment method' })
    .getByRole('button', { name: /^Cash/ })
    .click();
  await expect(page.getByRole('group', { name: 'How much' })).toContainText('cash due $361.20');
  await page.getByLabel('Cash tendered').fill('380');
  await expect(page.getByTestId('pay-change')).toHaveText('Change $18.80');
  // Client 2026-12-12: "Confirm & print" prints the INVOICE, not the payment receipt.
  await expectPdfTab(
    page,
    () => page.getByRole('button', { name: 'Confirm & print invoice' }).click(),
    'invoice',
  );
  await expect(page.getByTestId('invoice-balance')).toHaveText('$0.00');
  await expect(page.getByText(/change to give: \$18\.80/)).toBeVisible();
});

test('05-6. two people confirm at the same moment → two different invoice numbers', async ({
  browser,
}) => {
  const make = async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, AYESHA);
    await openPos(page);
    await page.getByRole('button', { name: 'Clear' }).click();
    await chooseCustomer(page, 'Daniel Okafor');
    await tile(page, 'Accent Cushion Set Gold').click();
    await expect(page.getByTestId('sale-total')).toHaveText('$48.29');
    return { context, page };
  };
  const a = await make();
  const b = await make();
  await Promise.all([
    a.page.getByRole('button', { name: 'Confirm & take payment' }).click(),
    b.page.getByRole('button', { name: 'Confirm & take payment' }).click(),
  ]);
  const number = async (p: Page) => {
    const text = await p.getByText(/^Invoice #\d+ · Daniel Okafor$/).textContent();
    return Number(/#(\d+)/.exec(text ?? '')?.[1]);
  };
  const numbers = [await number(a.page), await number(b.page)].sort();
  expect(numbers[1]! - numbers[0]!).toBe(1);
  await a.context.close();
  await b.context.close();
});

test('05-7/8. Reserved shows in Inventory; the Owner sees profit and can hide it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, OWNER);
  await mainMenu(page).getByRole('link', { name: 'Inventory' }).click();
  await page.getByLabel('Search product, SKU or color').fill('MIL-3-GRY');
  const row = page
    .getByRole('table', { name: 'Products' })
    .getByRole('row')
    .filter({ hasText: 'MIL-3-GRY' });
  await expect(row.getByRole('cell').nth(7)).toHaveText('1');
  await openPos(page);
  await page.getByRole('button', { name: 'Clear' }).click();
  await tile(page, 'Milano Sofa 3-Seater Grey').click();
  await tile(page, 'Oslo Coffee Table Walnut').click();
  await discount(page, 'Oslo Coffee Table', '10');
  await expect(page.getByTestId('sale-profit')).toContainText('Profit on this sale $703.10');
  // Cost, profit and the lowest price show on the selected line.
  await select(page, 'Milano Sofa 3-Seater');
  await expect(line(page, 'Milano Sofa 3-Seater')).toContainText('Lowest $847.06');
  await snap(page, 'pos-owner');
  await page.getByRole('button', { name: 'Hide profit' }).click();
  // Hidden means gone: no profit box at all (owner 2026-12-23).
  await expect(page.getByTestId('sale-profit')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show profit' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear' }).click();
});

test('payment due on the sale: On receipt (default) / 15 / 30 days / pick a date', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await openPos(page);
  await page.getByRole('button', { name: 'Clear' }).click();
  await tile(page, 'Accent Cushion Set Gold').click();
  await chooseCustomer(page, 'Sarah Thompson');
  // A small button that opens a pop-up (owner 2026-12-23: nothing opens inside the cart).
  await expect(page.getByTestId('pos-payment-due-button')).toHaveText('Due: On receipt');
  await page.getByTestId('pos-payment-due-button').click();
  const dueDialog = page.getByRole('dialog', { name: 'Payment due' });
  const due = page.getByTestId('pos-payment-due');
  await expect(due).toBeFocused();
  await expect(due.locator('option')).toHaveText([
    'On receipt',
    '15 days',
    '30 days',
    'Pick a date…',
  ]);
  await expect(due.locator('option:checked')).toHaveText('On receipt');
  await expect(page.getByTestId('pos-payment-due-date')).toHaveCount(0);
  await due.selectOption({ label: '15 days' });
  await expect(due.locator('option:checked')).toHaveText('15 days');
  await due.selectOption({ label: 'Pick a date…' });
  await page.getByTestId('pos-payment-due-date').fill('2099-03-15');
  await dueDialog.getByRole('button', { name: 'Save' }).click();
  await expect(dueDialog).toHaveCount(0);
  await expect(page.getByTestId('pos-payment-due-button')).toHaveText('Due: Mar 15');
  // Cancel keeps what was saved.
  await page.getByTestId('pos-payment-due-button').click();
  await due.selectOption({ label: '30 days' });
  await dueDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('pos-payment-due-button')).toHaveText('Due: Mar 15');
  await page.getByTestId('pos-confirm').click();
  await expect(page.getByTestId('pay-balance')).toBeVisible();
  await page.goto(page.url().replace(/\/pay$/, ''));
  await expect(page.getByTestId('invoice-payment-due')).toContainText('payment due 2099-03-15');
});

test('a cashier types a "Note on invoice" for this bill: saved and shown on the invoice', async ({
  page,
}) => {
  await signIn(page, AYESHA);
  await openPos(page);
  await page.getByRole('button', { name: 'Clear' }).click();
  await tile(page, 'Accent Cushion Set Gold').click();
  await chooseCustomer(page, 'Sarah Thompson');
  await expect(page.getByTestId('pos-invoice-note-button')).toHaveText('Note');
  await page.getByTestId('pos-invoice-note-button').click();
  // A pop-up with the box focused; Esc closes it without saving.
  const noteDialog = page.getByRole('dialog', { name: 'Note on invoice' });
  const note = page.getByTestId('pos-invoice-note');
  await expect(note).toBeFocused();
  await expect(note).toHaveValue(''); // empty by default
  await expect(note).toHaveAttribute('placeholder', /Our delivery team will call you/);
  await expect(note).toHaveAttribute('maxlength', '150');
  await note.fill('Not this one');
  await page.keyboard.press('Escape');
  await expect(noteDialog).toHaveCount(0);
  await expect(page.getByTestId('pos-invoice-note-button')).toHaveText('Note');
  await page.getByTestId('pos-invoice-note-button').click();
  await expect(note).toHaveValue('');
  await note.fill('Please call before 5 pm.');
  await expect(page.getByTestId('pos-invoice-note-count')).toHaveText('24 / 150');
  await note.press('Enter'); // Enter saves
  await expect(noteDialog).toHaveCount(0);
  // The button only says a note is there; the note itself is in the bar under the row.
  await expect(page.getByTestId('pos-invoice-note-button')).toHaveText('Note ✓');
  await expect(page.getByTestId('invoice-note-summary')).toContainText('Please call before 5 pm.');
  await expect(page.getByTestId('invoice-note-summary')).toHaveAttribute(
    'title',
    'Please call before 5 pm.',
  );
  await page.getByTestId('pos-confirm').click();
  await expect(page.getByTestId('pay-balance')).toBeVisible();
  await page.goto(page.url().replace(/\/pay$/, ''));
  await expect(page.getByTestId('invoice-note')).toHaveText(
    'Note on invoice: Please call before 5 pm.',
  );
  // The next sale starts without a note.
  await openPos(page);
  await tile(page, 'Accent Cushion Set Gold').click();
  await expect(page.getByTestId('pos-invoice-note-button')).toHaveText('Note');
  await page.getByTestId('pos-invoice-note-button').click();
  await expect(page.getByTestId('pos-invoice-note')).toHaveValue('');
  await page.keyboard.press('Escape');
});

test('a note on a product line (owner 2026-12-23): written on the selected line, kept on the invoice', async ({
  page,
}) => {
  await signIn(page, AYESHA);
  await openPos(page);
  await page.getByRole('button', { name: 'Clear' }).click();
  await tile(page, 'Accent Cushion Set Gold').click();
  await chooseCustomer(page, 'Sarah Thompson');
  await line(page, 'Accent Cushion Set').getByRole('button', { name: 'Note', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /^Note — / });
  await dialog.getByLabel(/Note for this line/).fill('Gift wrap, please');
  await dialog.getByRole('button', { name: 'Save note' }).click();
  await expect(line(page, 'Accent Cushion Set').getByTestId('line-note')).toHaveText(
    'Note: Gift wrap, please',
  );
  // The same product tapped again is a new line, so the note stays with the first one.
  await tile(page, 'Accent Cushion Set Gold').click();
  await expect(page.getByRole('group', { name: 'Line Accent Cushion Set' })).toHaveCount(2);
  await page.getByRole('button', { name: 'Remove line Accent Cushion Set' }).last().click();
  await page.getByTestId('pos-confirm').click();
  await expect(page.getByTestId('pay-balance')).toBeVisible();
  await page.goto(page.url().replace(/\/pay$/, ''));
  await expect(page.getByRole('main')).toContainText('Note: Gift wrap, please');
});

test('the delivery date, time window and charge stay with the cart after a reload (owner 2026-12-23)', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await openPos(page);
  await page.getByRole('button', { name: 'Clear' }).click();
  await tile(page, 'Accent Cushion Set Gold').click();
  await page.getByRole('button', { name: 'Delivery…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delivery details' });
  await dialog.getByLabel('Delivery charge').fill('200');
  await dialog.getByLabel('Delivery date').fill('2099-03-15');
  await dialog.getByRole('button', { name: 'Morning 9–12' }).click();
  await dialog.getByRole('button', { name: 'Save delivery' }).click();
  await expect(page.getByTestId('delivery-summary')).toContainText('Sun, Mar 15 · Morning 9–12');
  await page.reload();
  await expect(page.getByTestId('delivery-summary')).toContainText('Sun, Mar 15 · Morning 9–12');
  await expect(page.getByTestId('sale-delivery')).toHaveText('$200.00');
  // Clear forgets it.
  await page.getByRole('button', { name: 'Clear' }).click();
  await tile(page, 'Accent Cushion Set Gold').click();
  await expect(page.getByTestId('delivery-summary')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear' }).click();
});

test('06-1. estimate, the Wave steps: create → approve → send → edit (back to Draft) → approve → send → accept → convert, same total', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await openPos(page);
  await page.getByRole('button', { name: 'Clear' }).click();
  // No Quotation button any more; Estimate waits for a customer (client 2026-12-11).
  await expect(page.getByRole('button', { name: 'Quotation', exact: true })).toHaveCount(0);
  await tile(page, 'Nordic Bed Queen Oak').click();
  await expect(page.getByTestId('pos-estimate')).toBeDisabled();
  await chooseCustomer(page, 'Sarah Thompson');
  await page.getByTestId('pos-estimate').click();
  const today = shopDate(new Date());
  const plus30 = addDays(today, 30);
  await expect(page.getByLabel('Price guaranteed until')).toHaveValue(plus30);
  await page.getByTestId('estimate-save').click();
  const heading = page.getByRole('heading', { name: /^Estimate E-\d+$/ });
  await expect(heading).toBeVisible();
  const label = (await heading.textContent())!.replace('Estimate ', '');
  const id = page.url().split('/').pop()!;
  const status = page.getByTestId('estimate-status');
  await expect(status).toHaveText('Draft');
  await expect(page.getByTestId('estimate-valid-until')).toHaveText(plus30);
  // Each button only at its step; Convert only after Accepted (the server refuses it too).
  await expect(page.getByTestId('estimate-approve')).toBeEnabled();
  for (const b of ['estimate-send', 'estimate-mark-sent', 'estimate-accept', 'estimate-convert'])
    await expect(page.getByTestId(b)).toBeDisabled();
  const early = await page.request.post(`/api/quotations/${id}/convert`, {
    headers: { 'X-HCF-Request': '1' },
    data: {},
  });
  expect(early.status()).toBe(409);
  expect(((await early.json()) as { code: string }).code).toBe('NOT_ACCEPTED');

  await page.getByTestId('estimate-approve').click();
  await expect(status).toHaveText('Approved');
  await expect(page.getByTestId('est-step-approve')).toHaveAttribute('data-done', 'yes');
  await expect(page.getByTestId('est-step-approve')).toContainText('Approved');
  await expect(page.getByTestId('estimate-convert')).toBeDisabled();
  // Send estimate = email the PDF.
  await page.getByTestId('estimate-send').click();
  await page.getByRole('dialog').getByLabel('Send to').fill('sarah@example.com');
  await page.getByRole('dialog').getByRole('button', { name: 'Send email' }).click();
  await expect(status).toHaveText('Sent');
  await expect(page.getByTestId('estimate-resend')).toBeEnabled();
  await expect(page.getByTestId('estimate-convert')).toBeDisabled();
  await snap(page, 'estimate');

  // Edit after Sent: the sale screen, same E-number, back to Draft.
  await page.getByTestId('estimate-edit').click();
  await expect(page.getByTestId('pos-editing-estimate')).toContainText(label);
  await expect(page.getByTestId('pos-confirm')).toHaveCount(0);
  await tile(page, 'Accent Cushion Set Gold').click();
  await page.getByTestId('pos-estimate').click();
  await page.getByTestId('estimate-save').click();
  await expect(page.getByRole('heading', { name: `Estimate ${label}` })).toBeVisible();
  await expect(status).toHaveText('Draft');
  await expect(page.getByTestId('est-step-approve')).toHaveAttribute('data-done', 'no');
  await expect(page.getByTestId('est-step-create')).toContainText('Revised');
  await savePdf(page, 'quotation', id, 'estimate');

  await page.getByTestId('estimate-approve').click();
  await expect(status).toHaveText('Approved');
  await page.getByTestId('estimate-mark-sent').click();
  await expect(status).toHaveText('Sent');
  await page.getByTestId('estimate-accept').click();
  await expect(status).toHaveText('Accepted');
  await expect(page.getByTestId('estimate-edit')).toBeDisabled();
  const estimate = (await (await page.request.get(`/api/quotations/${id}`)).json()) as {
    totals: { total: string };
  };
  await page.getByTestId('estimate-convert').click();
  await expect(page.getByText(/^Invoice #\d+ · Sarah Thompson$/)).toBeVisible();
  const invoiceId = page.url().split('/').slice(-2)[0]!;
  const invoice = (await (await page.request.get(`/api/invoices/${invoiceId}`)).json()) as {
    totals: { total: string };
    quotation: { id: string } | null;
  };
  expect(invoice.totals.total).toBe(estimate.totals.total);
  expect(invoice.quotation?.id).toBe(id);
  await page.goto(`/sales/quotations/${id}`);
  await expect(status).toHaveText('Converted');
  await expect(page.getByTestId('estimate-invoice-link')).toBeVisible();
  // The Estimates list.
  await page.goto('/sales/estimates');
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(
    page.getByRole('row', { name: new RegExp(`${label} Sarah Thompson`) }),
  ).toContainText('Converted');
});

test('06-2/3. schedule invoice 184 with Ali R. ($60); delivered collecting 1,276.71 → paid, stock out, $60 expense', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, OWNER);
  await page.goto(`/sales/invoices/${invoice184}`);
  await page.getByRole('button', { name: 'Schedule delivery or pickup' }).click();
  const dialog = page.getByRole('dialog');
  // Today in the shop's time zone: the Deliveries page opens on today.
  const today = shopDate(new Date());
  // Same Date | Time window block as on the sale screen.
  await expect(dialog.getByLabel('Time window')).toBeDisabled();
  await dialog.getByLabel('Date').fill(today);
  await dialog.getByLabel('Time window').selectOption({ label: 'Afternoon 12–4' });
  await dialog.getByLabel('Delivered by').selectOption({ label: 'Ali R.' });
  await expect(dialog.getByLabel('Pay to driver')).toHaveValue('60.00');
  await dialog.getByRole('button', { name: 'Schedule' }).click();
  // Earlier sales may have taken their items at the counter, so the note number is not fixed.
  await expect(page.getByText(/DN-\d+ · Delivery/)).toBeVisible();
  await mainMenu(page).getByRole('link', { name: 'Deliveries' }).click();
  await expect(page.getByRole('table', { name: 'Deliveries' })).toContainText('Sarah Thompson');
  await snap(page, 'deliveries');
  await page.getByRole('link', { name: 'Mark delivered' }).click();
  await page.getByLabel('Received by (name)').fill('Sarah Thompson');
  await page.getByLabel('Stock leaves from').selectOption({ label: 'Warehouse' });
  await page
    .getByRole('group', { name: 'Balance collected by' })
    .getByRole('button', { name: 'Card' })
    .click();
  await expect(page.getByLabel(/Amount collected/)).toHaveValue('1276.71');
  await snap(page, 'mark-delivered');
  await savePdf(
    page,
    'delivery-note',
    page.url().split('/deliveries/')[1]!.split('/')[0]!,
    'delivery-note',
  );
  await page.getByRole('button', { name: 'Confirm delivery' }).click();
  await expect(page.getByTestId('invoice-balance')).toHaveText('$0.00');
  await expect(page.getByTestId('invoice-status')).toContainText('Completed');
  await expect(page.getByText('Expense: Delivery payment $60.00')).toBeVisible();
  await mainMenu(page).getByRole('link', { name: 'Expenses' }).click();
  const expense = page
    .getByRole('table', { name: 'Expenses' })
    .getByRole('row')
    .filter({ hasText: 'Delivery payment' });
  await expect(expense).toContainText('#184');
  await expect(expense).toContainText('$60.00');
});

test('06-4. cancel an undelivered order → credit note, stock back to Available', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await mainMenu(page).getByRole('link', { name: 'Sales & Invoices' }).click();
  await page.getByLabel('Search by invoice no., customer or phone').fill('185');
  await page.getByRole('link', { name: 'Invoice #185' }).click();
  await page.getByRole('button', { name: 'Cancel order' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Approved by').selectOption({ label: 'Maria S. (Manager)' });
  await dialog.getByLabel('Manager / Owner PIN').fill(MARIA.pin);
  await dialog.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByTestId('invoice-status')).toContainText('Cancelled');
  await expect(page.getByText(/CN-12 · cancellation · \$2,088\.93/)).toBeVisible();
  await mainMenu(page).getByRole('link', { name: 'Inventory' }).click();
  await page.getByLabel('Search product, SKU or color').fill('MOD-LOV-GRY');
  // The Grey set's row (while the search is applied the old list may still show for a moment).
  await page
    .getByRole('table', { name: 'Products' })
    .getByRole('row')
    .filter({ hasText: 'Modern Sofa Set' })
    .filter({ hasText: 'Grey · ' })
    .getByRole('button', { name: '3 pieces' })
    .click();
  const loveseat = page
    .getByRole('table', { name: 'Products' })
    .getByRole('row')
    .filter({ hasText: 'MOD-LOV-GRY' });
  await expect(loveseat.getByRole('cell').nth(7)).toHaveText('—'); // nothing reserved any more
});

test('06-5. email an invoice → queued until email works', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`/sales/invoices/${invoice184}`);
  await page.getByRole('button', { name: 'Email invoice' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send email' }).click();
  await expect(page.getByTestId('email-status').first()).toContainText('Queued');
  await expect(page.getByTestId('email-status').first()).toContainText('not set up');
});
