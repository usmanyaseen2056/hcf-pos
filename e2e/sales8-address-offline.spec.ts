import { expect, test } from '@playwright/test';
import { mainMenu, OWNER, signIn } from './helpers.js';

/**
 * Address suggestions are on by default, but the shop must work without internet (CLAUDE.md rule
 * 13). The browser-test server's suggestion service is a port nothing answers on, so this is the
 * "no internet" case: typing "123 Main" shows no suggestions, the address is typed by hand and the
 * customer is saved with it. Named "sales8-" so it runs after the sales files: it resets the data
 * to the sample sales, and sales.spec needs the untouched demo data.
 */
test.beforeAll(async ({ request }) => {
  const r = await request.post('http://127.0.0.1:3199/database/reset-sample');
  expect(r.ok()).toBe(true);
});

test('no internet: the address is typed by hand and saved', async ({ page }) => {
  await signIn(page, OWNER);
  await mainMenu(page).getByRole('link', { name: 'POS (New Sale)' }).click();
  await expect(page.getByRole('heading', { name: 'Current sale' })).toBeVisible();

  await page.getByRole('button', { name: /^(Choose customer|Change \/ New)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add new customer' }).click();
  await dialog.getByLabel('First name').fill('Omar');
  await dialog.getByLabel('Last name').fill('Offline');
  await dialog.getByLabel('Phone').fill('(403) 555-0199');

  const address = dialog.getByLabel('Address — start typing');
  await address.fill('123 Main');
  // The lookup is answered "offline" by our server; nothing to choose, the box keeps the text.
  const answer = await page.request.get('/api/addresses/suggest?q=123%20Main', {
    headers: { 'X-HCF-Background': '1' },
  });
  expect(await answer.json()).toEqual({ enabled: true, offline: true, suggestions: [] });
  await page.waitForTimeout(800); // longer than the 350 ms typing pause
  await expect(dialog.getByText(/Address suggestions/)).toHaveCount(0);
  await expect(address).toHaveValue('123 Main');

  await address.fill('123 Main St NE');
  await dialog.getByLabel('City').fill('Calgary');
  await dialog.getByLabel('Postal code').fill('t2e 0a1');
  await dialog.getByRole('button', { name: 'Save & use for this sale' }).click();
  await expect(page.getByTestId('sale-customer')).toHaveText('Omar Offline');

  const found = (await (await page.request.get('/api/customers?search=Omar%20Offline')).json()) as {
    name: string;
  }[];
  expect(found.map((c) => c.name)).toContain('Omar Offline');
});
