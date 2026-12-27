import { expect, test, type Page } from '@playwright/test';
import { AYESHA, OWNER, mainMenu, openSettingsTab, signIn } from './helpers.js';

/**
 * Client change requests (owner approved, 2026-12-08), in the browser:
 *  1. "+ Add new category" on the product form, without leaving the form.
 *  2. One delivery per sale: one Fulfilment choice; one delivery note; one delivery charge.
 *  3. Remove one piece of a set (1 of 4 chairs) from the cart line; the total follows calculations §5.
 *  4. "Estimate" button (Quotation removed on 2026-12-11).
 *  5. / 6. A supplier's Payments (total paid) and Files (add, open, deactivate — never deleted).
 *  8. Delivery companies: email, address, notes; picked when the sale schedules the delivery;
 *     shown on the invoice.
 * Runs after sales.spec (its invoice numbers stay as they are); no invoice number is assumed here.
 */
const id = (page: Page, testId: string) => page.getByTestId(testId);
const line = (page: Page, name: string) => page.getByLabel(`Line ${name}`, { exact: true });

test('8. Settings: a delivery company gets email, address and notes', async ({ page }) => {
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Delivery people');
  const row = page.getByRole('row').filter({ hasText: '[Delivery company]' });
  await row.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Email').fill('dispatch@delivery.example');
  await page.getByLabel('Address').fill('12 Industrial Way NE, Calgary');
  await page.getByLabel('Notes').fill('Book 2 days ahead');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row').filter({ hasText: '[Delivery company]' })).toContainText(
    'dispatch@delivery.example · 12 Industrial Way NE, Calgary · Book 2 days ahead',
  );
});

test('2 + 3 + 8. one delivery per sale; 1 of 4 chairs removed in the cart; company on the invoice', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await signIn(page, AYESHA);
  await page.goto('/pos');
  await page.getByRole('button', { name: 'Clear' }).click();

  // 4. Button names.
  await expect(page.getByRole('button', { name: 'Estimate', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Quotation', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Save as/ })).toHaveCount(0);

  await page.getByRole('button', { name: /^(Choose customer|Change \/ New)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Search customers').fill('Sarah');
  await dialog.getByRole('button', { name: /^Sarah Thompson/ }).click();

  // The whole set first, as it is.
  await page.getByRole('button', { name: 'Ria Dining Collection Beige', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add to sale' }).click();
  const set = line(page, 'Ria Dining Collection');
  await expect(set).toContainText('$1,299.00');

  // 3. One chair less, right on the cart line: pieces keep their own prices (rule of this set),
  //    799.00 + 3 × 149.00 = 1,246.00 (§5 INDIVIDUAL_PRICES).
  // The set line was just added, so it is selected: "Pieces" opens its pieces.
  await set.getByRole('button', { name: 'Pieces', exact: true }).click();
  await set.getByRole('button', { name: 'One less Ria Dining Chair' }).click();
  await expect(set).toContainText('3 of 4 × Ria Dining Chair');
  await expect(set).toContainText('$1,246.00');
  // Remove the table too → 3 × 149.00 = 447.00; then put it back.
  await set.getByRole('button', { name: 'Remove Ria Dining Table' }).click();
  await expect(set).toContainText('$447.00');
  // The last piece cannot be removed (a set line keeps at least one piece).
  await expect(set.getByRole('button', { name: 'Remove Ria Dining Chair' })).toBeDisabled();
  await set.getByRole('button', { name: 'Put back Ria Dining Table' }).click();
  await expect(set).toContainText('$1,246.00');

  await page.getByRole('button', { name: 'Oslo Coffee Table Oak', exact: true }).click();

  // 2. One Fulfilment for the whole sale — not one per line. "Delivery…" opens a pop-up.
  await expect(page.getByRole('group', { name: 'Fulfilment' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Delivery…' }).click();
  const dd = page.getByRole('dialog', { name: 'Delivery details' });
  await dd.getByLabel('Delivery charge').fill('79');
  // The time window waits for the date (owner, 2026-12-09).
  const slot = dd.getByRole('group', { name: 'Time window' });
  await expect(slot.getByRole('button', { name: 'Any time' })).toBeDisabled();
  await dd.getByLabel('Delivery date', { exact: true }).fill('2026-12-20');
  await expect(slot.getByRole('button')).toHaveText([
    'Any time',
    'Morning 9–12',
    'Afternoon 12–4',
    'Evening 4–8',
    'Custom',
  ]);
  await expect(slot.getByRole('button', { name: 'Any time' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await slot.getByRole('button', { name: 'Morning 9–12' }).click();
  await expect(dd.getByRole('group', { name: 'Custom time window' })).toHaveCount(0);
  // Custom: From and To side by side, empty until chosen; "To" before "From" is an error.
  await slot.getByRole('button', { name: 'Custom' }).click();
  const custom = dd.getByRole('group', { name: 'Custom time window' });
  await expect(custom.getByLabel('From')).toHaveValue('');
  await expect(custom.getByLabel('To')).toHaveValue('');
  await custom.getByLabel('From').fill('14:00');
  await custom.getByLabel('To').fill('10:00');
  await expect(custom.getByRole('alert')).toHaveText(
    'The "To" time must be later than the "From" time.',
  );
  await custom.getByLabel('To').fill('16:00');
  await expect(custom.getByRole('alert')).toHaveCount(0);
  // 8. Pick the delivery company when scheduling. A Cashier only picks: no "+ Add" (request A).
  const by = dd.getByRole('group', { name: 'Delivered by' });
  await by.getByLabel('Delivery company').selectOption({ label: '[Delivery company]' });
  await expect(by.getByRole('button', { name: '+ Add delivery company' })).toHaveCount(0);
  await expect(by).toContainText('To add a new company, ask a Manager or the Owner.');
  await dd.getByRole('button', { name: 'Save delivery' }).click();
  // Saved: a summary bar in the cart (tap to edit) and Delivery in the totals.
  await expect(page.getByTestId('delivery-summary')).toContainText(
    'Sun, Dec 20 · 14:00–16:00 · [Delivery company]',
  );
  await expect(id(page, 'sale-delivery')).toHaveText('$79.00');
  // 1,246.00 + 379.00 + 79.00 = 1,704.00; GST 85.20; total 1,789.20
  await expect(id(page, 'sale-subtotal')).toHaveText('$1,704.00');
  await expect(id(page, 'sale-gst')).toHaveText('$85.20');
  await expect(id(page, 'sale-total')).toHaveText('$1,789.20');

  await page.getByRole('button', { name: 'Confirm & take payment' }).click();
  await expect(page).toHaveURL(/\/sales\/invoices\/[0-9a-f-]+\/pay$/);
  await page.goto(page.url().replace(/\/pay$/, ''));

  // One delivery charge line, one delivery note, with the company.
  const items = page.getByRole('table', { name: 'Items' });
  await expect(items.getByText('Delivery charge')).toHaveCount(1);
  await expect(items).toContainText('3 × Ria Dining Chair');
  await expect(page.getByText(/DN-\d+ · Delivery/)).toHaveCount(1);
  await expect(page.getByText('[Delivery company]').first()).toBeVisible();
});

test('1. "+ Add new category" from the product form', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/inventory/new/single');
  await page.getByLabel('Category').selectOption({ label: '+ Add new category' });
  const dialog = page.getByRole('dialog', { name: 'Add new category' });
  await dialog.getByLabel('Category name').fill('Massage Chairs');
  await dialog.getByRole('button', { name: 'Add category' }).click();
  await expect(dialog).toHaveCount(0);
  // Chosen in the form, which is still the new-product form.
  await expect(page.getByLabel('Category').locator('option:checked')).toHaveText('Massage Chairs');
  await expect(page).toHaveURL(/\/inventory\/new\/single$/);
});

test('5 + 6 + 7. supplier: company first, payments with total, files added and deactivated', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await mainMenu(page).getByRole('link', { name: 'Suppliers' }).click();
  await page.getByRole('button', { name: 'Add supplier' }).click();
  // 7. "Company name", then the contact person.
  await page.getByLabel('Company name').fill('Westwood Furniture Ltd.');
  await page.getByLabel('Contact person (optional)').fill('Raj Patel');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('supplier-Westwood Furniture Ltd.')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Suppliers' })).toContainText('Raj Patel');
  await expect(page.getByTestId('supplier-contact')).toContainText('Raj Patel');

  // Tabs: Ledger | Bills | Payments | Files (n) (client 2026-12-12).
  const tabs = page.getByRole('tablist', { name: 'Supplier sections' });
  await expect(tabs.getByRole('tab')).toHaveText(['Ledger', 'Bills', 'Payments', 'Files (0)']);

  // 5. Payments tab (none yet) with the total paid.
  await tabs.getByRole('tab', { name: 'Payments' }).click();
  const payments = page.getByRole('region', { name: 'Payments' });
  await expect(payments).toContainText('No payments to this supplier yet.');
  await expect(page.getByTestId('supplier-total-paid')).toHaveText('Total paid $0.00');

  // 6. "Add file" in the supplier header (next to Edit details): note, choose the file → it
  //    uploads, the Files tab opens and the new file is highlighted.
  await page.getByTestId('supplier-add-file').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Note (optional)').fill('List of goods 2027');
  await dialog.getByLabel('Choose a file to add').setInputFiles({
    name: 'Westwood goods.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n'),
  });
  await expect(dialog).toHaveCount(0);
  await expect(tabs.getByRole('tab', { name: 'Files (1)' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const files = page.getByRole('region', { name: 'Files' });
  await expect(page.getByTestId('supplier-file-new')).toContainText('Westwood goods.pdf');
  await expect(page.getByTestId('supplier-file-new')).toContainText('New');
  const table = files.getByRole('table', { name: 'Supplier files' });
  await expect(table).toContainText('Westwood goods.pdf');
  await expect(table).toContainText('List of goods 2027');
  const href = await table.getByRole('link', { name: 'Westwood goods.pdf' }).getAttribute('href');
  const res = await page.request.get(href!);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('application/pdf');

  await table.getByRole('button', { name: 'Deactivate' }).click();
  await expect(files.getByText('No files yet.')).toBeVisible();
  await files.getByLabel(/Show deactivated/).check();
  await expect(table).toContainText('Deactivated');
  await table.getByRole('button', { name: 'Show again' }).click();
  await expect(table.getByRole('button', { name: 'Deactivate' })).toBeVisible();
});

test('B. sale screen: products and cart scroll separately; customer, total and payment stay in view', async ({
  page,
}) => {
  await signIn(page, AYESHA);
  for (const [width, height] of [
    [1920, 1080],
    [1366, 768],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/pos');
    await page.getByRole('button', { name: 'Clear' }).click();
    const adds = page.locator('.tile__add');
    for (let i = 0; i < 8; i++) {
      await adds.nth(i).click();
      const dialog = page.getByRole('dialog');
      if (await dialog.isVisible())
        await dialog.getByRole('button', { name: 'Add to sale' }).click();
    }
    await page.getByRole('button', { name: 'Delivery…' }).click();
    // The delivery pop-up is compact: every box 44px high, charge | date and From | To side by side.
    const dd = page.getByRole('dialog', { name: 'Delivery details' });
    await dd.getByLabel('Delivery date', { exact: true }).fill('2026-12-20');
    await dd.getByRole('button', { name: 'Custom' }).click();
    const when = await page.evaluate(() => {
      const r = (el: Element) => el.getBoundingClientRect();
      const inputs = [
        ...document.querySelectorAll(
          '.delivery-dialog__grid .input, .delivery-when__custom .input',
        ),
      ].map(r);
      return { heights: inputs.map((x) => Math.round(x.height)), tops: inputs.map((x) => x.top) };
    });
    expect(when.heights, `${width}×${height}: charge, date, From, To`).toEqual([44, 44, 44, 44]);
    expect(when.tops[0], 'charge and date on one row').toBe(when.tops[1]);
    expect(when.tops[2], 'From and To side by side').toBe(when.tops[3]);
    await dd.getByRole('button', { name: 'Save delivery' }).click();
    await expect(page.getByTestId('delivery-summary')).toContainText('Sun, Dec 20 · Any time');
    await expect(page.getByTestId('sale-total')).toBeVisible();
    const sizes = await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!;
      const content = box('.content');
      return {
        page: content.scrollHeight - content.clientHeight,
        // Compact rows (client 2026-12-27): 8 lines fit; more lines scroll inside the panel.
        cart: getComputedStyle(box('.cart__body')).overflowY,
        products: box('.tiles--products').scrollHeight - box('.tiles--products').clientHeight,
      };
    });
    expect(sizes.page, `${width}×${height}: the page itself does not scroll`).toBeLessThan(5);
    expect(sizes.cart, 'the cart lines scroll inside the panel').toBe('auto');
    expect(sizes.products, 'the products scroll on their own').toBeGreaterThan(0);
    // Scroll both lists to the bottom: the customer, the total and the buttons are still in view.
    await page.locator('.cart__body').evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.locator('.tiles--products').evaluate((el) => el.scrollTo(0, el.scrollHeight));
    for (const el of [
      page.getByRole('button', { name: /^(Choose customer|Change \/ New)$/ }),
      page.getByTestId('sale-total'),
      page.getByRole('button', { name: 'Confirm & take payment' }),
      page.getByRole('button', { name: 'Estimate', exact: true }),
      page.getByLabel('Search product by name, SKU or color'),
    ])
      await expect(el).toBeInViewport();
  }
  await page.getByRole('button', { name: 'Clear' }).click();
});

test('A. "Delivered by" card: the Owner adds a company without leaving the sale; no date needed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await signIn(page, OWNER);
  await page.goto('/pos');
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.getByRole('button', { name: /^(Choose customer|Change \/ New)$/ }).click();
  const customers = page.getByRole('dialog');
  await customers.getByLabel('Search customers').fill('Sarah');
  await customers.getByRole('button', { name: /^Sarah Thompson/ }).click();
  await page.getByRole('button', { name: 'Oslo Coffee Table Oak', exact: true }).click();

  // Pickup: no card. "Delivery…": the card in the pop-up at once, before any date.
  const by = page.getByRole('group', { name: 'Delivered by' });
  await page.getByRole('button', { name: 'Pickup', exact: true }).click();
  await expect(by).toHaveCount(0);
  await page.getByRole('button', { name: 'Delivery…' }).click();
  await expect(by).toBeVisible();
  await expect(page.getByLabel('Delivery date', { exact: true })).toHaveValue('');
  await expect(by.getByLabel('Delivery company')).toHaveValue('');

  // + Add delivery company: a small window; the new company is chosen, its phone and address shown.
  await by.getByRole('button', { name: '+ Add delivery company' }).click();
  const add = page.getByRole('dialog', { name: 'Add delivery company' });
  await add.getByRole('button', { name: 'Add company' }).click();
  await expect(add.getByRole('alert')).toHaveText('Write the company name.');
  await add.getByLabel('Company name *').fill('Prairie Freight Co.');
  await add.getByLabel('Phone').fill('(403) 555-0177');
  await add.getByLabel('Email').fill('dispatch@prairiefreight.example');
  await add.getByLabel('Address').fill('4410 61 Ave SE, Calgary AB');
  await add.getByLabel('Notes').fill('Call the day before');
  await add.getByRole('button', { name: 'Add company' }).click();
  await expect(add).toHaveCount(0);
  await expect(by.getByLabel('Delivery company')).toHaveValue(/[0-9a-f-]{36}/);
  await expect(by.getByLabel('Delivery company').locator('option:checked')).toHaveText(
    'Prairie Freight Co.',
  );
  await expect(page.getByTestId('delivered-by-details')).toHaveText(
    '☎ (403) 555-01774410 61 Ave SE, Calgary AB',
  );

  // The same name again is refused in the window, nothing changes.
  await by.getByRole('button', { name: '+ Add delivery company' }).click();
  await add.getByLabel('Company name *').fill('prairie freight co.');
  await add.getByRole('button', { name: 'Add company' }).click();
  await expect(add.getByRole('alert')).toHaveText(
    '"Prairie Freight Co." already exists in Delivery people.',
  );
  await add.getByRole('button', { name: 'Cancel' }).click();
  await page
    .getByRole('dialog', { name: 'Delivery details' })
    .getByRole('button', { name: 'Save delivery' })
    .click();
  await expect(page.getByTestId('delivery-summary')).toContainText(
    'No date yet · Prairie Freight Co.',
  );

  // Confirm without a date: the delivery is made with the company, "no date yet".
  await page.getByRole('button', { name: 'Confirm & take payment' }).click();
  await expect(page).toHaveURL(/\/sales\/invoices\/[0-9a-f-]+\/pay$/);
  await page.goto(page.url().replace(/\/pay$/, ''));
  await expect(page.getByText(/DN-\d+ · Delivery/)).toHaveCount(1);
  await expect(page.getByText('no date yet').first()).toBeVisible();
  await expect(page.getByText('Prairie Freight Co.').first()).toBeVisible();

  // Settings → Delivery people has it, with the details typed; the Activity log says so.
  await openSettingsTab(page, 'Delivery people');
  await expect(page.getByRole('row').filter({ hasText: 'Prairie Freight Co.' })).toContainText(
    'dispatch@prairiefreight.example · 4410 61 Ave SE, Calgary AB · Call the day before',
  );
  await openSettingsTab(page, 'Activity log');
  await expect(page.getByRole('cell', { name: 'Delivery person added' }).first()).toBeVisible();
});

test('A. typing in "Add delivery company" stays in its field while the sale screen updates', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await signIn(page, OWNER);
  await page.goto('/pos');
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.getByRole('button', { name: 'Oslo Coffee Table Oak', exact: true }).click();
  await page.getByRole('button', { name: 'Delivery…' }).click();
  await page
    .getByRole('group', { name: 'Delivered by' })
    .getByRole('button', { name: '+ Add delivery company' })
    .click();
  const add = page.getByRole('dialog', { name: 'Add delivery company' });
  const fields = [
    ['Company name *', 'Bow River Movers'],
    ['Phone', '(403) 555-0199'],
    ['Email', 'hello@bowriver.example'],
    ['Address', '12 Main St NE, Calgary AB'],
    ['Notes', 'Back door only'],
  ] as const;
  let size = 0;
  for (const [label, text] of fields) {
    const box = add.getByLabel(label, { exact: true });
    await box.click();
    for (const [i, ch] of [...text].entries()) {
      await page.keyboard.type(ch);
      // The sale screen behind re-renders (window size changes) while typing.
      if (i % 4 === 0)
        await page.setViewportSize({ width: 1600, height: 1000 - (++size % 2) * 40 });
    }
    await expect(box).toBeFocused();
    await expect(box).toHaveValue(text);
  }
  for (const [label, text] of fields)
    await expect(add.getByLabel(label, { exact: true })).toHaveValue(text);
  await add.getByRole('button', { name: 'Cancel' }).click();
  await page
    .getByRole('dialog', { name: 'Delivery details' })
    .getByRole('button', { name: 'Cancel' })
    .click();
  await page.getByRole('button', { name: 'Clear' }).click();
});
