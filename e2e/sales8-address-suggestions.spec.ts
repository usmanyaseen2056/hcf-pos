import { expect, test, type Locator, type Page } from '@playwright/test';
import { mainMenu, OWNER, signIn } from './helpers.js';

/**
 * The address dropdown (2026-12-13) in "Add new customer" and on the Customers page. The answers
 * are made up here, so the test needs no internet and every request is counted.
 */
const STREETS = ['SE', 'SW', 'NE', 'NW', 'Crescent'];
const suggestions = STREETS.map((s, k) => ({
  line1: `123 Main Street ${s}`,
  city: k < 4 ? 'Calgary' : 'Airdrie',
  province: 'AB',
  postalCode: `T2G 1J${k + 1}`,
}));
const snap = async (page: Page, name: string) => {
  if (process.env.SCREENSHOT_DIR)
    await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png` });
};

/** Answer the suggestion requests; the returned list holds every text that was searched. */
async function fakeSuggestions(page: Page, delay = 0) {
  const asked: string[] = [];
  await page.route('**/api/addresses/suggest?*', async (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('q')!);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    await route.fulfill({
      json: { enabled: true, suggestions, attribution: '© OpenStreetMap contributors' },
    });
  });
  return asked;
}
const longerThanTypingPause = (page: Page) => page.waitForTimeout(900);

async function newCustomerForm(page: Page) {
  await page.goto('/pos');
  await page.getByRole('button', { name: /^(Choose customer|Change \/ New)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add new customer' }).click();
  return dialog;
}
const listIn = (form: Locator) => form.getByTestId('address-suggestions');

test('new customer: pick → everything filled, list closed, no second request until typing again', async ({
  page,
}) => {
  const asked = await fakeSuggestions(page);
  await signIn(page, OWNER);
  const form = await newCustomerForm(page);
  const address = form.getByLabel('Address — start typing');
  const city = form.getByLabel('City');
  const before = await city.boundingBox();
  await address.fill('123 Main');
  const rows = form.getByRole('option');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText('123 Main Street SE');
  await expect(rows.first()).toContainText('Calgary, AB T2G 1J1');
  await expect(listIn(form)).toContainText('© OpenStreetMap contributors');
  // The list lies over the form: the fields below do not move.
  expect(await city.boundingBox()).toEqual(before);
  await rows.nth(1).hover();
  await expect(rows.nth(1)).toHaveCSS('background-color', 'rgb(243, 235, 217)');
  await snap(page, 'address-dialog');

  await city.fill('Elsewhere');
  await address.fill('123 Main S');
  await expect(rows).toHaveCount(5);
  expect(asked).toEqual(['123 Main', '123 Main S']);
  await rows.nth(4).click();
  await expect(address).toHaveValue('123 Main Street Crescent');
  await expect(city).toHaveValue('Airdrie');
  await expect(form.getByLabel('Postal code')).toHaveValue('T2G 1J5');
  await expect(listIn(form)).toHaveCount(0);
  await longerThanTypingPause(page);
  await expect(listIn(form)).toHaveCount(0);
  expect(asked).toHaveLength(2);

  // Typing again searches again.
  await address.press('End');
  await address.pressSequentially(' N');
  await expect(rows).toHaveCount(5);
  expect(asked).toHaveLength(3);
});

test('keyboard: ↑ ↓ move, Enter picks, Esc closes only the list; clicking outside closes', async ({
  page,
}) => {
  const asked = await fakeSuggestions(page);
  await signIn(page, OWNER);
  const form = await newCustomerForm(page);
  const address = form.getByLabel('Address — start typing');
  const selected = form.getByRole('option', { selected: true });
  await address.fill('123 Main');
  await expect(form.getByRole('option')).toHaveCount(5);
  await expect(selected).toHaveCount(0);
  await address.press('ArrowDown');
  await address.press('ArrowDown');
  await expect(selected).toContainText('Street SW');
  await address.press('ArrowUp');
  await expect(selected).toContainText('Street SE');
  await address.press('Escape');
  await expect(listIn(form)).toHaveCount(0);
  await expect(form).toBeVisible(); // the customer dialog stays open
  await expect(address).toHaveValue('123 Main');

  await address.fill('123 Main St');
  await expect(form.getByRole('option')).toHaveCount(5);
  await form.getByRole('heading', { name: 'Add new customer' }).click();
  await expect(listIn(form)).toHaveCount(0);

  await address.fill('123 Main Str');
  await expect(form.getByRole('option')).toHaveCount(5);
  await address.press('ArrowDown');
  await address.press('Enter');
  await expect(address).toHaveValue('123 Main Street SE');
  await expect(form.getByLabel('Postal code')).toHaveValue('T2G 1J1');
  await expect(listIn(form)).toHaveCount(0);
  await longerThanTypingPause(page);
  expect(asked).toHaveLength(3);
});

test('a slow answer that arrives after leaving the box does not open the list', async ({
  page,
}) => {
  const asked = await fakeSuggestions(page, 1000);
  await signIn(page, OWNER);
  const form = await newCustomerForm(page);
  const address = form.getByLabel('Address — start typing');
  await address.fill('123 Main');
  await expect.poll(() => asked.length).toBe(1);
  await form.getByLabel('City').click(); // left the box before the answer came
  await page.waitForTimeout(1500);
  await expect(listIn(form)).toHaveCount(0);
});

test('Customers page: the same dropdown; opening a customer searches nothing', async ({ page }) => {
  const asked = await fakeSuggestions(page);
  await signIn(page, OWNER);
  await mainMenu(page).getByRole('link', { name: 'Customers' }).click();
  await page.getByRole('button', { name: /Sarah Thompson/ }).click();
  const address = page.getByLabel(/^Address .*\(type to search\)/).first();
  await expect(address).toHaveValue(/\S/);
  await longerThanTypingPause(page);
  expect(asked).toEqual([]);
  await address.fill('123 Main');
  await expect(page.getByTestId('address-suggestions').getByRole('option')).toHaveCount(5);
  // The box is at the bottom of the screen: the whole list is still shown.
  await expect(page.getByTestId('address-suggestions')).toBeInViewport({ ratio: 1 });
  await address.press('ArrowDown');
  await snap(page, 'address-page');
  await address.press('Enter');
  await expect(address).toHaveValue('123 Main Street SE');
  await expect(page.getByLabel('Postal code').first()).toHaveValue('T2G 1J1');
  await longerThanTypingPause(page);
  await expect(page.getByTestId('address-suggestions')).toHaveCount(0);
  expect(asked).toEqual(['123 Main']);
});

test('a street without a known postal code: says so, keeps the house number, code left to type', async ({
  page,
}) => {
  await page.route('**/api/addresses/suggest?*', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        suggestions: [
          { line1: '1001 Macleod Trail SE', city: 'Calgary', province: 'AB', postalCode: '' },
        ],
      },
    }),
  );
  await signIn(page, OWNER);
  const form = await newCustomerForm(page);
  await form.getByLabel('Postal code').fill('T2G 1J8');
  await form.getByLabel('Address — start typing').fill('1001 Macleod');
  const row = form.getByRole('option');
  await expect(row).toHaveText(
    /1001 Macleod Trail SE.*Calgary, AB · postal code not known, please type it/,
  );
  await row.click();
  await expect(form.getByLabel('Address — start typing')).toHaveValue('1001 Macleod Trail SE');
  await expect(form.getByLabel('Postal code')).toHaveValue('');
});
