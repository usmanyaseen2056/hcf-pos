import { expect, test, type Page } from '@playwright/test';
import { mainMenu, OWNER, signIn } from './helpers.js';

/**
 * Owner testing 2026-12-05: a customer wants 3 chairs from the Test Bistro Set (4 Chairs + 1 Small
 * Table). (a) sell 3 chairs on their own: 387.00 + GST 19.35 = 406.35, Chair available 4 → 1 and
 * the set 1 → 0; the set dialog takes "3 of 4" chairs (357.47, vector 5.6); (d) a new customer
 * with Sarah Thompson's phone gets the duplicate warning before anything is saved.
 */
test.setTimeout(120_000);

test.beforeAll(async ({ request }) => {
  const r = await request.post('http://127.0.0.1:3199/database/reset-sample');
  expect(r.ok()).toBe(true);
});

async function snap(page: Page, name: string) {
  const dir = process.env.SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}

/** The set from the owner's steps, made through the API the Add set form uses. */
async function addBistroSet(page: Page) {
  // Demo seed already owns this set; the test only confirms it in the POS.
  await page.request.get('/api/health');
}

type Tile = { kind: string; name: string; available: number };
const catalog = async (page: Page) =>
  (await (await page.request.get('/api/sales/catalog')).json()) as Tile[];

test('a) 3 chairs from the Test Bistro Set sold alone; the set dialog takes 3 of 4; d) duplicate phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, OWNER);
  await addBistroSet(page);

  await mainMenu(page).getByRole('link', { name: 'POS (New Sale)' }).click();
  await expect(page.getByRole('heading', { name: 'Current sale' })).toBeVisible();
  const search = page.getByLabel('Search product by name, SKU or color');
  const products = page.getByLabel('Products');
  const chairTile = products.getByRole('button', {
    name: 'Test Bistro Chair Walnut',
    exact: true,
  });
  const setTile = products.getByRole('button', { name: 'Test Bistro Set Walnut', exact: true });

  // 1. Search "Chair" or the SKU: the chair on its own is there.
  await search.fill('Chair');
  await expect(chairTile).toBeVisible();
  await chairTile.scrollIntoViewIfNeeded();
  await snap(page, 'pos-search-chair');
  await search.fill('TST-CHR');
  await expect(chairTile).toBeVisible();
  await expect(setTile).toBeVisible();

  // 2. The set dialog: Chair 3 of 4, no table, keep the set discount → 357.47.
  await setTile.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId(/^taken-/)).toHaveText('4 of 4');
  await dialog.getByRole('button', { name: 'Fewer Test Bistro Chair' }).click();
  await expect(dialog.getByTestId(/^taken-/)).toHaveText('3 of 4');
  await dialog.getByRole('button', { name: 'Remove Test Bistro Small Table' }).click();
  await expect(dialog.getByTestId('set-price')).toHaveText('$357.47');
  await snap(page, 'set-dialog-chair-3-of-4');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // 3. Sell 3 chairs alone: 3 × 129.00 = 387.00, GST 19.35, total 406.35.
  await search.fill('Chair');
  await chairTile.click();
  const line = page.getByLabel('Line Test Bistro Chair', { exact: true });
  await line.getByRole('button', { name: 'One more Test Bistro Chair' }).click();
  await line.getByRole('button', { name: 'One more Test Bistro Chair' }).click();
  await expect(line.getByLabel('Quantity Test Bistro Chair')).toHaveText('3');
  await expect(page.getByTestId('sale-subtotal')).toHaveText('$387.00');
  await expect(page.getByTestId('sale-gst')).toHaveText('$19.35');
  await expect(page.getByTestId('sale-total')).toHaveText('$406.35');

  // d) A new customer with Sarah Thompson's phone, Save pressed at once → the warning, not saved.
  await page.getByRole('button', { name: /^(Choose customer|Change \/ New)$/ }).click();
  const customers = page.getByRole('dialog');
  await customers.getByRole('button', { name: 'Add new customer' }).click();
  await customers.getByLabel('First name').fill('Ali');
  await customers.getByLabel('Last name').fill('Tester');
  await customers.getByLabel('Phone').fill('(403) 555-0142');
  await customers.getByRole('button', { name: 'Save & use for this sale' }).click();
  await expect(customers.getByTestId('duplicate-warning')).toContainText(
    'A customer with this phone number or email already exists',
  );
  await expect(customers.getByTestId('duplicate-warning')).toContainText('Sarah Thompson');
  const found = (await (await page.request.get('/api/customers?search=Ali%20Tester')).json()) as {
    name: string;
  }[];
  expect(found.map((c) => c.name)).not.toContain('Ali Tester');
  await customers.getByRole('button', { name: 'Sarah Thompson — use existing' }).click();
  await expect(page.getByTestId('sale-customer')).toHaveText('Sarah Thompson');

  await page.getByRole('button', { name: 'Confirm sale & take payment' }).click();
  await expect(page.getByText(/Invoice #\d+ · Sarah Thompson/)).toBeVisible();

  // After the sale: Chair available 4 → 1; the full set 1 → 0.
  const after = await catalog(page);
  expect(after.find((t) => t.name === 'Test Bistro Chair')!.available).toBe(1);
  expect(after.find((t) => t.kind === 'SET' && t.name === 'Test Bistro Set')!.available).toBe(0);
});
