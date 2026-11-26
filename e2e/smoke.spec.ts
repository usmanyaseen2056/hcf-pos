import { expect, test, type Page } from '@playwright/test';

/** Uses the demo data (pnpm db:seed): owner/owner123, ayesha/ayesha123. No wrong passwords here. */

const MENU = [
  'Dashboard',
  'POS (New Sale)',
  'Sales & Invoices',
  'Customers',
  'Inventory',
  'Purchases',
  'Suppliers',
  'Deliveries',
  'Returns',
  'Expenses',
  'Tasks',
  'Reports',
  'Settings',
];

async function signIn(page: Page, name: string, password: string) {
  await page.goto('/');
  // First visit on this computer: "Which computer is this?"
  const pc2 = page.getByRole('button', { name: 'PC-2' });
  if (await pc2.isVisible({ timeout: 5_000 }).catch(() => false)) await pc2.click();
  await expect(page.getByRole('heading', { name: 'Who is signing in?' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await page.getByLabel(/Password for/).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
}

test('the sign-in screen shows the user tiles and remembers the computer', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'PC-2' }).click();
  await expect(page.getByText('Point of Sale · PC-2')).toBeVisible();
  for (const name of ['Owner', 'Maria S.', 'Ayesha K.', 'Bilal R.']) {
    await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  }
  await page.reload();
  await expect(page.getByText('Point of Sale · PC-2')).toBeVisible();
});

test('the Owner sees every menu item, and each one opens its page', async ({ page }) => {
  await signIn(page, 'Owner', 'owner123');
  const sidebar = page.getByRole('navigation', { name: 'Main menu' });
  await expect(sidebar).toHaveCSS('background-color', 'rgb(15, 15, 15)');
  for (const label of MENU) {
    await sidebar.getByRole('link', { name: label, exact: true }).click();
    if (label === 'Dashboard')
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Owner');
    else await expect(page.getByRole('heading', { level: 1 })).toHaveText(label);
  }
  await expect(page.getByText('Owner · PC-2')).toBeVisible();
});

test('a cashier does not see Settings, and typing its address is refused', async ({ page }) => {
  await signIn(page, 'Ayesha K.', 'ayesha123');
  const sidebar = page.getByRole('navigation', { name: 'Main menu' });
  await expect(sidebar.getByRole('link', { name: 'POS (New Sale)' })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await page.goto('/settings/users');
  await expect(page.getByText('Access refused')).toBeVisible();
});

test('the health box and pill say the database is connected', async ({ page }) => {
  await signIn(page, 'Owner', 'owner123');
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('link', { name: 'Dashboard' })
    .click();
  await expect(page.getByTestId('health-database')).toHaveText('connected');
  await expect(page.getByText('Shop server connected')).toBeVisible();
});

test('sign out returns to the sign-in screen', async ({ page }) => {
  await signIn(page, 'Owner', 'owner123');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Who is signing in?' })).toBeVisible();
});
