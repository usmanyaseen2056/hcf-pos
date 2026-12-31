import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { AYESHA, mainMenu, MARIA, openSettingsTab, OWNER, signIn, signOut } from './helpers.js';

/**
 * Phase 04 — the owner's test checklist, clicked through as a person would
 * (own database hcf_pos_e2e; see apps/api/test/support/e2e-stack.ts).
 */

const SAMPLE = fileURLToPath(
  new URL('../docs/templates/sample-products-one-bad-row.xlsx', import.meta.url),
);

const openInventory = async (page: Page) => {
  await mainMenu(page).getByRole('link', { name: 'Inventory' }).click();
  await expect(page.getByRole('table', { name: 'Products' })).toBeVisible();
};
const rowOf = (page: Page, product: string, variant: string) =>
  page
    .getByRole('table', { name: 'Products' })
    .getByRole('row')
    .filter({ hasText: product })
    .filter({ hasText: variant });
/** The row's cells, once the row is there (the list refreshes after typing in the search box). */
async function cells(page: Page, product: string, variant: string) {
  const row = rowOf(page, product, variant).first();
  await expect(row).toBeVisible();
  return row.getByRole('cell').allInnerTexts();
}

test.describe.configure({ mode: 'serial' });

test('1. add the Gold Pedestal Side Table: 2 finishes, stock in Showroom and Warehouse', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await openInventory(page);
  await page.getByRole('link', { name: 'Add single item' }).click();
  await page.getByLabel('Product name').fill('Gold Pedestal Side Table');
  await page.getByLabel('Category').selectOption({ label: 'Side Tables' });
  await page.getByLabel('Shape').selectOption('Round');
  await page.getByLabel('Diameter (in)').fill('18');
  await page.getByLabel('Purchase cost').fill('95.00');
  await page.getByLabel('Selling price (before GST)').fill('249.00');
  await expect(page.getByTestId('profit')).toHaveText(
    'Profit per item $154.00 (61.8%) · Owner only',
  );
  await page.getByLabel('Finish 1', { exact: true }).fill('White marble / Gold');
  await page.getByLabel('SKU White marble / Gold').fill('SIDE-WHT-GLD');
  await page.getByLabel('Opening stock Showroom White marble / Gold').fill('1');
  await page.getByLabel('Opening stock Warehouse White marble / Gold').fill('3');
  await page.getByRole('button', { name: 'Add finish / colour' }).click();
  await page.getByLabel('Finish 2', { exact: true }).fill('Black marble / Gold');
  await page.getByLabel('Opening stock Warehouse Black marble / Gold').fill('2');
  // Client 2026-12-31: staff type the SKU or press Generate (the usual pattern, editable).
  await page.getByRole('button', { name: 'Generate a SKU for Black marble / Gold' }).click();
  await expect(page.getByLabel('SKU Black marble / Gold')).toHaveValue(/^GLD-BLC/);
  await page.getByRole('button', { name: 'Save product' }).click();

  await expect(page.getByRole('table', { name: 'Products' })).toBeVisible();
  await page.getByLabel('Search product, SKU or color').fill('Gold Pedestal');
  // Photo | Product | SKU | Cost | Price | Showroom | Warehouse | Reserved | Available | Status
  expect(
    (await cells(page, 'Gold Pedestal Side Table', 'White marble / Gold')).slice(2, 9),
  ).toEqual(['SIDE-WHT-GLD', '$95.00', '$249.00', '1', '3', '—', '4']);
  const black = await cells(page, 'Gold Pedestal Side Table', 'Black marble / Gold');
  expect(black[2]).toMatch(/^GLD-BLC/); // from Generate
  expect(black.slice(5, 9)).toEqual(['0', '2', '—', '2']);
});

test('2. add a 3-piece sofa set: sets available = the lowest piece stock', async ({ page }) => {
  await signIn(page, OWNER);
  await openInventory(page);
  await page.getByRole('link', { name: 'Add set' }).click();
  await page.getByLabel('Product name').fill('Tess Sofa Set');
  await page.getByLabel('Category').selectOption({ label: 'Sofas' });
  await page.getByRole('button', { name: 'Add piece' }).click();
  const pieces = [
    ['Sofa', '900.00', '1699.99', '5'],
    ['Loveseat', '650.00', '1299.99', '3'],
    ['Chair', '350.00', '799.99', '4'],
  ];
  for (const [i, [name, cost, price]] of pieces.entries()) {
    await page.getByLabel(`Piece ${i + 1} name`).fill(name!);
    await page.getByLabel(`Piece ${i + 1} purchase cost`).fill(cost!);
    await page.getByLabel(`Piece ${i + 1} price if sold alone`).fill(price!);
  }
  await page.getByLabel('Price for the full set (before GST)').fill('3599.99');
  await expect(page.getByTestId('set-figures')).toContainText(
    'Set cost $1,900.00 · Profit $1,699.99 (47.2%)',
  );
  await expect(page.getByTestId('set-saving')).toHaveText(
    'Bought one by one: $3,799.97. Customer saves $199.98.',
  );
  await page.getByLabel('Colour 1', { exact: true }).fill('Grey');
  for (const [name, , , qty] of pieces) {
    await page.getByLabel(`Opening stock Warehouse Grey ${name}`).fill(qty!);
  }
  await expect(page.getByTestId('full-sets-0')).toHaveText('You can sell 3 full sets in Grey.');
  await page.getByRole('button', { name: 'Save product' }).click();

  await page.getByLabel('Search product, SKU or color').fill('Tess');
  const row = await cells(page, 'Tess Sofa Set', 'Grey');
  // A set's pieces may be in different places: sets are counted only in Available.
  expect(row.slice(5, 9)).toEqual(['—', '—', '—', '3 sets']);
});

test('3–5. transfer a chair, adjust only with a PIN, never below zero', async ({ page }) => {
  await signIn(page, OWNER);
  await openInventory(page);
  await page.getByRole('link', { name: 'Stock adjustment' }).click();
  await expect(page.getByRole('region', { name: 'Stock adjustment' })).toBeVisible();
  // Sets are built from single products (calculations §18): the set's Chair is its own product.
  await page.getByLabel('Product', { exact: true }).fill('Tess');
  await page.getByRole('button', { name: /Tess Sofa Set — Chair · Grey/ }).click();
  await expect(page.getByTestId('adjust-warehouse')).toHaveText('4');

  // 3. Warehouse → Showroom: both numbers change; the history shows the transfer.
  await page.getByLabel('Move Warehouse → Showroom').check();
  await page.getByLabel('Quantity').fill('1');
  await expect(page.getByTestId('adjust-after')).toHaveText('Showroom after 1 · Warehouse after 3');
  await page.getByRole('button', { name: 'Save adjustment' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: /Saved as transfer TR-\d+/ }),
  ).toBeVisible();
  await expect(page.getByTestId('adjust-showroom')).toHaveText('1');
  await expect(page.getByTestId('adjust-warehouse')).toHaveText('3');
  await page.getByRole('link', { name: 'History' }).click();
  const movements = page.getByRole('table', { name: 'Movements' });
  await expect(movements.getByRole('row').filter({ hasText: 'Transfer in' })).toContainText(
    'Showroom',
  );
  await expect(movements.getByRole('row').filter({ hasText: 'Transfer out' })).toContainText(
    'Warehouse',
  );
  await page.getByRole('link', { name: 'Move or adjust' }).click();

  // 4. Remove 1 without a PIN → refused. With Maria's PIN → done.
  await page.getByLabel('Remove (lost / found less)').check();
  await page.getByLabel('Where').selectOption('Showroom');
  await page.getByLabel('Reason').selectOption('Lost / stolen');
  await page.getByLabel('Quantity').fill('1');
  await page.getByRole('button', { name: 'Save adjustment' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'A Manager or Owner PIN is needed for this change.',
  );
  await expect(page.getByTestId('adjust-showroom')).toHaveText('1');
  await page.getByLabel('Approved by').selectOption({ label: 'Maria S. (Manager)' });
  await page.getByLabel('Manager / Owner PIN').fill(MARIA.pin);
  await page.getByRole('button', { name: 'Save adjustment' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  await expect(page.getByTestId('adjust-showroom')).toHaveText('0');

  // 5. More than there is → refused, nothing changes.
  await page.getByLabel('Where').selectOption('Warehouse');
  await page.getByLabel('Quantity').fill('99');
  await page.getByLabel('Manager / Owner PIN').fill(MARIA.pin);
  await page.getByRole('button', { name: 'Save adjustment' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Not enough stock: only 3 for sale here. Stock can never go below zero.',
  );
  await expect(page.getByTestId('adjust-warehouse')).toHaveText('3');
});

test('6. a cashier does not see purchase cost, and cannot add products or change stock', async ({
  page,
}) => {
  await signIn(page, AYESHA);
  await openInventory(page);
  const table = page.getByRole('table', { name: 'Products' });
  await expect(table.getByRole('columnheader', { name: 'Selling price' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Purchase cost' })).toHaveCount(0);
  await expect(page.getByText('Stock value (at cost)')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Add set' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Stock adjustment' })).toHaveCount(0);
  await page.goto('/inventory/import');
  await expect(page.getByText('Access refused')).toBeVisible();
});

test('7. import the sample Excel file with one bad row: good rows imported, bad row explained', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await openInventory(page);
  await page.getByRole('link', { name: 'Import from Excel' }).click();
  await page.getByLabel(/Excel file \(\.xlsx\) or CSV/).setInputFiles(SAMPLE);
  await expect(page.getByTestId('import-ready')).toHaveText('8'); // 7 product rows + 3 "Sets" rows, less the bad and the existing one
  await expect(page.getByTestId('import-need-fixing')).toHaveText('1');
  await expect(page.getByTestId('import-duplicates')).toHaveText('1');
  await expect(page.getByRole('table', { name: 'Problems' }).getByRole('row').nth(1)).toHaveText(
    /7\s*Category “Side Table” unknown — did you mean “Side Tables”\?/,
  );
  await expect(page.getByRole('table', { name: 'Skipped — already exists' })).toContainText(
    'Milano Sofa 3-Seater · Grey (MIL-3-GRY)already exists - price and stock NOT changed',
  );
  // Nothing is imported until the file is clean…
  await expect(page.getByRole('button', { name: /^Import \d+ products?$/ })).toBeDisabled();
  // …unless the Owner chooses the good rows only.
  await page.getByRole('button', { name: 'Import the good rows only' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toContainText(
    'Imported 4 products: 5 SKUs, 20 units of opening stock',
  );

  await openInventory(page);
  await page.getByLabel('Search product, SKU or color').fill('Bistro');
  await expect(rowOf(page, 'Bistro Dining Set', 'Black')).toBeVisible();
  await page.getByLabel('Search product, SKU or color').fill('Cleo');
  await expect(page.getByText('No products match.')).toBeVisible();

  await openSettingsTab(page, 'Activity log');
  await expect(page.getByRole('cell', { name: 'Products imported' }).first()).toBeVisible();
  await signOut(page);
});

test('logo: the client logo on the sign-in screen, the menu and Business settings', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('img', { name: 'Home Comfort Furniture' }).first()).toBeVisible();
  await signIn(page, OWNER);
  await expect(mainMenu(page).getByRole('img', { name: 'Home Comfort Furniture' })).toBeVisible();
  await openSettingsTab(page, 'Business & invoice');
  await expect(page.getByRole('img', { name: 'Current logo', exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Current logo for printing' })).toBeVisible();
});

test('categories: Settings → Categories lists the details each category asks for', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Categories');
  await expect(
    page
      .getByRole('table', { name: 'Categories' })
      .getByRole('row')
      .filter({ hasText: 'Side Tables' }),
  ).toContainText('Shape *, Tabletop material, Base finish, Diameter (in)');
});

/** Screenshots for the owner's review: SCREENSHOT_DIR=… pnpm test:e2e. */
async function snap(page: Page, name: string) {
  const dir = process.env.SCREENSHOT_DIR;
  if (!dir) return;
  await page.screenshot({ path: `${dir}/${name}.png` });
  // Also on a common small office screen.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.screenshot({ path: `${dir}/${name}-1366.png` });
  if (size) await page.setViewportSize(size);
}

test('8. long list: only the rows scroll; the search, buttons and headings stay in view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, OWNER);
  await openInventory(page);
  const table = page.getByRole('table', { name: 'Products' });
  await expect(page.getByRole('status').filter({ hasText: /^\d+ items$/ })).toBeVisible();
  await snap(page, 'inventory-owner');
  await page.locator('.list-box').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(page.getByLabel('Search product, SKU or color')).toBeInViewport();
  await expect(table.getByRole('columnheader', { name: 'Product' })).toBeInViewport();
  await expect(mainMenu(page)).toBeInViewport();
  // A set shows what it is built from (calculations §18) and how many full sets can be sold.
  await page.getByLabel('Search product, SKU or color').fill('Ria Dining');
  const ria = await cells(page, 'Ria Dining Collection', 'Beige');
  expect(ria[1]).toContain('Beige · Set: Ria Dining Table + 4 × Ria Dining Chair');
  expect(ria[8]).toMatch(/^\d+ sets?$/);
  await signOut(page);
  await signIn(page, AYESHA);
  await openInventory(page);
  await expect(page.getByRole('link', { name: 'Re-stock' })).toHaveCount(0);
  await snap(page, 'inventory-cashier');
});

test('9. Re-stock: the sold-out Beige chair blocks its set; change the order qty; Owner dashboard card', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, OWNER);
  await page.goto('/owner');
  const card = page.getByTestId('restock-needed');
  await expect(card).toHaveText(/^\d+ items?$/);
  await page.getByRole('link', { name: 'Open the Re-stock list' }).click();
  const table = page.getByRole('table', { name: 'Re-stock' });
  // The set's pieces are single products (calculations §18): "Modern Chair" blocks the set.
  const chair = table.getByRole('row').filter({ hasText: 'Modern Chair' }).filter({
    hasText: 'Beige',
  });
  await expect(chair).toContainText('Set blocked: Modern Sofa Set (Beige) — out of stock');
  await expect(chair.getByRole('textbox')).toHaveValue('4');
  await expect(
    table
      .getByRole('row')
      .filter({ hasText: /^Modern Sofa\b(?! Set)/ })
      .filter({ hasText: 'Beige' }),
  ).toHaveCount(0);
  await expect(table.getByRole('row', { name: /^\[Supplier A\]/ })).toBeVisible();
  await chair.getByRole('textbox').fill('6');
  await expect(page.getByRole('button', { name: 'Back to suggested' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Last purchase cost' })).toBeVisible();
  await snap(page, 'restock-owner');
  if (process.env.SCREENSHOT_DIR) {
    await openSettingsTab(page, 'Activity log');
    await expect(page.getByRole('status').filter({ hasText: /^Entries 1–/ })).toBeVisible();
    await snap(page, 'activity-log');
    await openSettingsTab(page, 'Users & permissions');
    await expect(page.getByRole('status').filter({ hasText: /^\d+ users$/ })).toBeVisible();
    await snap(page, 'users');
  }

  // The cashier has no Re-stock list at all (refused by the API too).
  await signOut(page);
  await signIn(page, AYESHA);
  await page.goto('/inventory/restock');
  await expect(page.getByText('Access refused')).toBeVisible();
});

test('10. add product: SKU follows the finish, defaults only for new finishes, no blank or twin finishes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, OWNER);
  await openInventory(page);
  await page.getByRole('link', { name: 'Add single item' }).click();
  await page.getByLabel('Product name').fill('Sofa');
  await page.getByLabel('Category').selectOption({ label: 'Sofas' });
  await page.getByLabel('Purchase cost — default for new finishes').fill('500');
  await page.getByLabel('Selling price (before GST) — default for new finishes').fill('999');
  await page.getByLabel('Width (in)').fill('88');
  await page.getByLabel('Depth (in)').fill('35');
  await page.getByLabel('Height (in)').fill('31');

  // Client 2026-12-31: the SKU is typed by staff; "Generate" fills the usual code from the
  // product and finish names ("grey" → SOF-GRY), which can still be edited.
  const generate = (finish: string) =>
    page.getByRole('button', { name: `Generate a SKU for ${finish}` });
  await expect(page.getByLabel('SKU Colour 1', { exact: true })).toHaveAttribute(
    'placeholder',
    'Type SKU',
  );
  await page.getByLabel('Finish 1', { exact: true }).fill('grey');
  await expect(page.getByLabel('SKU grey')).toHaveValue('');
  await generate('grey').click();
  await expect(page.getByLabel('SKU grey')).toHaveValue('SOF-GRY');
  await page.getByLabel('Finish 1', { exact: true }).blur();
  await expect(page.getByLabel('Finish 1', { exact: true })).toHaveValue('Grey'); // B6
  await expect(page.getByLabel('Price Grey')).toHaveValue('999'); // B3 default

  // B2: a new finish starts empty except the defaults; a blank one is refused.
  await page.getByRole('button', { name: 'Add finish / colour' }).click();
  await expect(page.getByLabel('Finish 2', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('SKU Colour 2', { exact: true })).toHaveValue('');
  await expect(generate('Colour 2')).toBeDisabled(); // no finish name yet
  await expect(page.getByLabel('Price Colour 2')).toHaveValue('999');
  await page.getByRole('button', { name: 'Save product' }).click();
  // The message sits under that finish (red border) and at the bottom.
  await expect(page.getByLabel('Finish 2', { exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(page.getByRole('alert').first()).toHaveText(
    'This finish has no name: type one, or remove the row.',
  );
  // B6: the same finish twice is shown before saving.
  await page.getByLabel('Finish 2', { exact: true }).fill('GREY');
  await expect(page.getByText('Already in the list').first()).toBeVisible();
  await page.getByLabel('Finish 2', { exact: true }).fill('Charcoal');
  // B4: Re-stock to is a number field.
  // Stock alerts are tucked away; defaults alert 1, re-stock to 3; "08" is kept as 8.
  await page.getByText('Stock alerts (optional)').click();
  await expect(page.getByLabel('Low-stock alert Grey')).toHaveValue('1');
  await expect(page.getByLabel('Re-stock to Grey')).toHaveValue('3');
  await page.getByLabel('Re-stock to Grey').fill('08');
  await expect(page.getByLabel('Re-stock to Grey')).toHaveValue('8');
  await snap(page, 'add-product');
  // The SKU is required: Charcoal has none yet.
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page.getByRole('alert').first()).toHaveText(
    'Type a SKU for every finish, or press Generate.',
  );
  await expect(page.getByLabel('SKU Charcoal', { exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  // A SKU another product has is refused with a clear message.
  await page.getByLabel('SKU Charcoal', { exact: true }).fill('mil-3-gry');
  await expect(page.getByLabel('SKU Charcoal', { exact: true })).toHaveValue('MIL-3-GRY');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page.getByRole('alert').first()).toHaveText(
    'SKU MIL-3-GRY is already used by another product.',
  );
  await generate('Charcoal').click();
  await expect(page.getByLabel('SKU Charcoal', { exact: true })).toHaveValue('SOF-CHR');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page.getByRole('table', { name: 'Products' })).toBeVisible();

  // B5: on edit, stock is shown, not typed, with a link to adjust / transfer it.
  await page.getByLabel('Search product, SKU or color').fill('SOF-GRY');
  // The row whose SKU cell is SOF-GRY (sets show "3 pieces" there, not a code).
  await page
    .getByRole('table', { name: 'Products' })
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: 'SOF-GRY', exact: true }) })
    .getByRole('link', { name: 'Edit' })
    .click();
  await expect(page.getByLabel(/Opening stock Showroom Grey/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Adjust / transfer' }).first()).toBeVisible();
  await expect(page.getByLabel('Width (in)')).toHaveValue('88');
});

test('11. add set: quantity per piece, one row per colour × piece, piece-removal rules', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, OWNER);
  await openInventory(page);
  // Bug 1: the gold button says "Add set" (also while the mouse is on it) and opens the set form.
  const addSet = page.getByRole('link', { name: 'Add set' });
  await addSet.hover();
  await expect(addSet).toHaveCSS('color', 'rgb(255, 255, 255)');
  await addSet.click();
  await expect(page.getByRole('heading', { name: 'Add product — set' })).toBeVisible();
  await snap(page, 'add-set-empty');

  await page.getByLabel('Product name').fill('Nova Dining Set');
  await page.getByLabel('Category').selectOption({ label: 'Dining' });
  await page.getByRole('button', { name: 'Add piece' }).click();
  const pieces = [
    ['Table', '400.00', '899.00'],
    ['Chair', '80.00', '199.00'],
    ['Bench', '150.00', '349.00'],
  ];
  for (const [i, [name, cost, price]] of pieces.entries()) {
    await page.getByLabel(`Piece ${i + 1} name`).fill(name!);
    await page.getByLabel(`Piece ${i + 1} purchase cost`).fill(cost!);
    await page.getByLabel(`Piece ${i + 1} price if sold alone`).fill(price!);
  }
  // Money boxes: numbers right-aligned.
  await expect(page.getByLabel('Piece 1 purchase cost')).toHaveCSS('text-align', 'right');
  await expect(page.getByLabel('Piece 1 price if sold alone')).toHaveCSS('text-align', 'right');
  await snapFull(page, 'add-set-3-pieces');
  await page.setViewportSize({ width: 1440, height: 900 });

  // One quantity per piece, default 1 (sets are built from single products, calculations §18).
  await expect(page.getByLabel('Piece 2 how many in the set')).toHaveValue('1');
  await page.getByLabel('Piece 2 how many in the set').fill('4');
  await page.getByLabel('Price for the full set (before GST)').fill('1999.00');

  // Bug 5: each colour gets one row per piece, piece name shown; codes only when asked for.
  await page.getByLabel('Colour 1', { exact: true }).fill('Walnut');
  await page.getByRole('button', { name: 'Add colour' }).click();
  await page.getByLabel('Colour 2', { exact: true }).fill('Oak');
  await expect(page.getByLabel('SKU Walnut Table')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show product codes' }).click();
  for (const colour of ['Walnut', 'Oak']) {
    for (const [piece] of pieces)
      await expect(page.getByLabel(`SKU ${colour} ${piece}`)).toBeVisible();
    await expect(
      page.getByRole('table', { name: `Stock ${colour}` }).getByRole('cell', { name: 'Bench' }),
    ).toHaveCount(1);
  }
  // Bug 6: short placeholder.
  await page.getByRole('button', { name: 'Add colour' }).click();
  await expect(page.getByLabel('SKU Colour 3 Table')).toHaveAttribute('placeholder', 'Auto');
  // Owner 2026-12-22: a colour added by mistake can be removed again (only while not saved).
  await page.getByRole('button', { name: 'Remove Colour 3' }).click();
  await expect(page.getByLabel('Colour 3', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Colour 2', { exact: true })).toHaveValue('Oak');
  await page.getByRole('button', { name: 'Remove Oak' }).click();
  await expect(page.getByRole('table', { name: 'Stock Oak' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remove (Walnut|Colour)/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add colour' }).click();
  await page.getByLabel('Colour 2', { exact: true }).fill('Oak');

  // Bug 7: the price choices appear only after "Yes". Client 2026-12-28: own price first and
  // chosen; a live table shows each piece bought alone: Bench 349 × 1,999 / 2,044 = 341.32 (§5).
  const keep = page.getByRole('radio', { name: /^Give the set discount even when pieces/ });
  const own = page.getByRole('radio', { name: /^Each piece at its own price \(recommended\)/ });
  await expect(keep).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Yes', exact: true }).check();
  await expect(own).toBeChecked();
  const alone = page.getByTestId('set-alone');
  await expect(alone.getByRole('row', { name: /^Bench alone/ })).toHaveText('Bench alone$349.00');
  await keep.check();
  await expect(keep).toBeChecked();
  await expect(alone.getByRole('row', { name: /^Bench alone/ })).toHaveText(
    'Bench alone$341.32customer saves $7.68',
  );
  await own.check();
  await expect(own).toBeChecked();
  await snapFull(page, 'add-set-filled');
});

/** The whole page, top to bottom (for the owner's review). */
async function snapFull(page: Page, name: string) {
  const dir = process.env.SCREENSHOT_DIR;
  if (!dir) return;
  // Only the page area scrolls (the menu stays put), so make the window as tall as the page.
  const height = await page.locator('.content').evaluate((el) => el.scrollHeight);
  await page.setViewportSize({ width: 1440, height });
  await page.screenshot({ path: `${dir}/${name}.png` });
}

test('12. owner testing: menu order, category first, Beds sizes, set contents, errors at their field', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, OWNER);
  // 1. Menu: Customers where POS was, POS where Customers was.
  const links = await mainMenu(page).getByRole('link').allInnerTexts();
  expect(links.slice(0, 4)).toEqual([
    'Dashboard',
    'Customers',
    'Sales & Invoices',
    'POS (New Sale)',
  ]);
  await snap(page, 'sidebar');

  // A bed set: sizes instead of W × D × H.
  await page.goto('/inventory/new/set');
  // 2. Category comes first.
  await expect(page.getByLabel('Category')).toBeVisible();
  const labels = await page
    .getByRole('region', { name: 'About the set' })
    .locator('label')
    .allInnerTexts();
  expect(labels[0]).toMatch(/^Category/);
  expect(labels[1]).toBe('Product name');
  await page.getByLabel('Category').selectOption({ label: 'Beds' });
  await page.getByLabel('Product name').fill('Aurora Bedroom Set');
  await page.getByLabel('Piece 1 name').fill('Bed frame');
  await page.getByLabel('Piece 2 name').fill('Nightstand');
  // 3. Beds: a size pick-list, no W × D × H boxes.
  await expect(page.getByLabel('Piece 1 width (in)')).toHaveCount(0);
  await page.getByLabel('Piece 1 size').selectOption('Queen');
  await page.getByLabel('Piece 2 how many in the set').fill('02');
  await expect(page.getByLabel('Piece 2 how many in the set')).toHaveValue('2'); // 8. no leading zero
  await page.getByLabel('Piece 1 purchase cost').fill('600');
  await page.getByLabel('Piece 2 purchase cost').fill('90');
  // 7. Missing individual price → no negative saving, a clear hint instead.
  await page.getByLabel('Piece 1 price if sold alone').fill('1299');
  await page.getByLabel('Price for the full set (before GST)').fill('1499');
  await expect(page.getByText("Enter each piece's price to see the saving.")).toBeVisible();
  await page.getByLabel('Colour 1', { exact: true }).fill('Walnut');
  // 6. Saving with a missing price points at that field.
  await page.getByRole('button', { name: 'Save product' }).click();
  const price2 = page.getByLabel('Piece 2 price if sold alone');
  await expect(price2).toHaveAttribute('aria-invalid', 'true');
  await expect(price2).toBeInViewport();
  await expect(
    page.getByText('Every selling price must be an amount like 249.00.').first(),
  ).toBeVisible();
  await page.getByLabel('Piece 2 price if sold alone').fill('199');
  // Pieces alone: 1,299 + 2 × 199 = 1,697. A set price above that is a warning, never "−".
  await page.getByLabel('Price for the full set (before GST)').fill('1799');
  await expect(page.getByText('Set price is higher than buying pieces separately')).toBeVisible();
  await page.getByLabel('Price for the full set (before GST)').fill('1599');
  await expect(page.getByText(/Customer saves \$98\.00/)).toBeVisible();
  await snapFull(page, 'add-set-bed');
  await page.setViewportSize({ width: 1440, height: 900 });

  // A sofa set: W × D × H in a small "Details" line under each piece.
  await page.goto('/inventory/new/set');
  await page.getByLabel('Category').selectOption({ label: 'Sofas' });
  await page.getByLabel('Product name').fill('Haven Sofa Set');
  for (const [i, [name, cost, price, w]] of [
    ['Sofa', '900', '1699.99', '88'],
    ['Loveseat', '650', '1299.99', '64'],
  ].entries()) {
    await page.getByLabel(`Piece ${i + 1} name`).fill(name!);
    await page.getByLabel(`Piece ${i + 1} width (in)`).fill(w!);
    await page.getByLabel(`Piece ${i + 1} depth (in)`).fill('38');
    await page.getByLabel(`Piece ${i + 1} height (in)`).fill('34');
    await page.getByLabel(`Piece ${i + 1} purchase cost`).fill(cost!);
    await page.getByLabel(`Piece ${i + 1} price if sold alone`).fill(price!);
  }
  await page.getByLabel('Price for the full set (before GST)').fill('2799.99');
  await page.getByLabel('Colour 1', { exact: true }).fill('Grey');
  // Every piece is its own product, sold alone too (owner 2026-12-09): no "Can be sold alone"
  // box and no "another size" button; one set price.
  await expect(page.getByText('Can be sold alone')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /another size/ })).toHaveCount(0);
  await expect(page.getByLabel('Piece 2 price if sold alone')).toHaveValue('1299.99');
  await snapFull(page, 'add-set-sofa');
  await page.setViewportSize({ width: 1440, height: 900 });

  // 5. Single item: W, D, H on one line, same size.
  await page.goto('/inventory/new/single');
  await page.getByLabel('Category').selectOption({ label: 'Coffee Tables' });
  const boxes = await Promise.all(
    ['Width (in)', 'Depth (in)', 'Height (in)'].map((l) => page.getByLabel(l).boundingBox()),
  );
  expect(new Set(boxes.map((b) => Math.round(b!.y))).size).toBe(1);
  expect(new Set(boxes.map((b) => Math.round(b!.height))).size).toBe(1);
  expect(new Set(boxes.map((b) => Math.round(b!.width))).size).toBe(1);
  await snapFull(page, 'add-single');
});

test('13. owner review 2026-12-22: a set uses a product the shop sells; one price per colour; edit shows real stock', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await page.goto('/inventory/new/set');
  await page.getByLabel('Category').selectOption({ label: 'Sofas' });
  await page.getByLabel('Product name').fill('Duo Living Set');
  // Piece 1: a new Sofa. Piece 2: the Oslo Coffee Table the shop already sells (same stock).
  await page.getByLabel('Piece 1 name').fill('Sofa');
  await page.getByLabel('Piece 1 purchase cost').fill('900.00');
  await page.getByLabel('Piece 1 price if sold alone').fill('1500.00');
  await page
    .getByRole('radiogroup', { name: 'Piece 2 is' })
    .getByRole('radio', { name: 'A product I already sell' })
    .check();
  await page.getByLabel('Search products for piece 2').fill('Oslo');
  await page.getByRole('button', { name: 'Oslo Coffee Table' }).click();
  await expect(page.getByTestId('piece-item-2')).toHaveText('Oslo Coffee Table');
  await expect(page.getByLabel('Piece 2 price if sold alone')).toHaveCount(0);
  await expect(page.getByText('$349.00 – $379.00')).toBeVisible();

  // Two colours: the table's Walnut and Oak are chosen by name; each colour its own set price.
  await page.getByLabel('Colour 1', { exact: true }).fill('Walnut');
  await page.getByRole('button', { name: 'Add colour' }).click();
  await page.getByLabel('Colour 2', { exact: true }).fill('Oak');
  await expect(page.getByLabel('Colour of Walnut Oslo Coffee Table')).toContainText('Walnut');
  await expect(
    page.getByLabel('Colour of Oak Oslo Coffee Table').locator('option:checked'),
  ).toHaveText(/^Oak · OSL-CT-OAK/);
  await page.getByLabel('Set price — Walnut (before GST)').fill('1749.00');
  await page.getByLabel('Set price — Oak (before GST)').fill('1779.00');
  // Walnut 1,500 + 349 = 1,849; Oak 1,500 + 379 = 1,879: both save 100.
  await expect(page.getByTestId('set-saving')).toHaveText(
    'Bought one by one: $1,849.00. Customer saves $100.00.',
  );
  await expect(page.getByTestId('set-saving-1')).toHaveText(
    'Bought one by one: $1,879.00. Customer saves $100.00.',
  );
  await page.getByLabel('Opening stock Warehouse Walnut Sofa').fill('2');
  await page.getByLabel('Opening stock Warehouse Oak Sofa').fill('1');
  // The table's real stock: Walnut 1 + 1, Oak 1 + 2.
  await expect(page.getByTestId('stock-warehouse-Oak Oslo Coffee Table')).toHaveText('2');
  await expect(page.getByTestId('full-sets-0')).toHaveText('You can sell 2 full sets in Walnut.');
  await expect(page.getByTestId('full-sets-1')).toHaveText('You can sell 1 full sets in Oak.');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page).toHaveURL(/\/inventory$/);

  await page.getByLabel('Search product, SKU or color').fill('Duo Living');
  expect((await cells(page, 'Duo Living Set', 'Walnut')).slice(4, 9)).toEqual([
    '$1,749.00',
    '—',
    '—',
    '—',
    '2 sets',
  ]);
  expect((await cells(page, 'Duo Living Set', 'Oak'))[4]).toBe('$1,779.00');
  // No second coffee table was made.
  const oslo = (await (
    await page.request.get('/api/inventory?search=Oslo%20Coffee&filter=all')
  ).json()) as { rows: { product: string }[] };
  expect(new Set(oslo.rows.map((r) => r.product))).toEqual(new Set(['Oslo Coffee Table']));

  // Edit: prices as saved, the real stock, pieces changed on their own page.
  await rowOf(page, 'Duo Living Set', 'Walnut').first().getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Duo Living Set' })).toBeVisible();
  await expect(page.getByLabel('Set price — Walnut (before GST)')).toHaveValue('1749.00');
  await expect(page.getByLabel('Set price — Oak (before GST)')).toHaveValue('1779.00');
  await expect(page.getByTestId('stock-warehouse-Walnut Sofa')).toHaveText('2');
  await expect(page.getByTestId('stock-showroom-Oak Oslo Coffee Table')).toHaveText('1');
  await expect(page.getByLabel('Piece 1 name')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Edit item' })).toHaveCount(2);
  await snapFull(page, 'edit-set-existing-pieces');
});

test('14. owner 2026-12-22: a piece made in Add set is shown under its set, not on its own', async ({
  page,
}) => {
  await signIn(page, OWNER);
  // The Sofa made with the Duo Living Set in test 13.
  const found = (await (
    await page.request.get('/api/inventory?search=Duo%20Living&filter=all')
  ).json()) as {
    rows: { product: string; variant: string; pieces: { name: string; code: string }[] }[];
  };
  expect(found.rows.map((r) => r.product)).toEqual(['Duo Living Set', 'Duo Living Set']);
  const sofaCode = found.rows
    .find((r) => r.variant === 'Walnut')!
    .pieces.find((p) => p.name === 'Duo Living Set — Sofa')!.code;

  // Inventory: one row per set colour; the arrow opens its pieces with their own stock.
  await openInventory(page);
  await page.getByLabel('Search product, SKU or color').fill('Duo Living');
  await expect(rowOf(page, 'Duo Living Set', 'Walnut')).toHaveCount(1);
  await expect(page.getByTestId(`set-piece-${sofaCode}`)).toHaveCount(0);
  await page.getByRole('button', { name: 'Show pieces of Duo Living Set · Walnut' }).click();
  await expect(page.getByTestId(`set-piece-${sofaCode}`)).toBeVisible();
  await expect(page.getByTestId(`inventory-warehouse-${sofaCode}`)).toHaveText('2');
  await expect(
    page
      .getByTestId(`set-piece-${sofaCode}`)
      .getByRole('link', { name: 'Edit Duo Living Set — Sofa' }),
  ).toBeVisible();
  // A search that finds only the piece shows its set, already open.
  await page.getByLabel('Search product, SKU or color').fill('Set — Sofa');
  await expect(page.getByTestId(`set-piece-${sofaCode}`).first()).toBeVisible();

  // Sale screen: the set has a tile, the Sofa has none unless its exact SKU or name is typed.
  await page.goto('/pos');
  const tiles = page.getByLabel('Products', { exact: true });
  const search = page.getByLabel('Search product by name, SKU or color');
  await search.fill('Duo Living');
  await expect(tiles.getByRole('button', { name: 'Duo Living Set Walnut' })).toBeVisible();
  await expect(tiles.getByRole('button', { name: /Duo Living Set — Sofa/ })).toHaveCount(0);
  await search.fill(sofaCode);
  await expect(tiles.getByRole('button', { name: /Duo Living Set — Sofa/ })).toHaveCount(1);
  // The piece's own name finds it too: the Walnut and the Oak sofa.
  await search.fill('Sofa');
  await expect(tiles.getByRole('button', { name: /Duo Living Set — Sofa/ })).toHaveCount(2);
});
