import { expect, test } from '@playwright/test';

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

test('app loads with the black & gold sidebar and every menu item', async ({ page }) => {
  await page.goto('/');
  const sidebar = page.getByRole('navigation', { name: 'Main menu' });
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByText('HCF', { exact: true })).toBeVisible();
  await expect(sidebar).toHaveCSS('background-color', 'rgb(15, 15, 15)');
  for (const label of MENU) {
    await expect(sidebar.getByRole('link', { name: label, exact: true })).toBeVisible();
  }
});

test('each menu item opens its page', async ({ page }) => {
  await page.goto('/');
  const sidebar = page.getByRole('navigation', { name: 'Main menu' });
  for (const label of MENU) {
    await sidebar.getByRole('link', { name: label, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(label);
    await expect(sidebar.getByRole('link', { name: label, exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
  }
});

test('health box shows the database is connected', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('health-database')).toHaveText('connected');
  await expect(page.getByText('Shop server connected')).toBeVisible();
});
