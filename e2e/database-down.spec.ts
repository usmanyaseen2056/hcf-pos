import { expect, test } from '@playwright/test';
import {
  databaseDown,
  databaseUp,
  mainMenu,
  openSettingsTab,
  OWNER,
  pill,
  signIn,
  signInHeading,
  switchAwayAndBack,
} from './helpers.js';

/**
 * Owner test step 7 (Phase 03): the database stops, then comes back, while the app is open.
 * The pill turns red, then green again; nobody is signed out; and every screen recovers by itself —
 * no reload, no restart. Simulated with the browser tests' own database switch (connections cut
 * and refused, as when PostgreSQL stops): the development database and Docker are never touched.
 */
test('database down, then back: the pill turns red then green, and the app recovers by itself', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Business & invoice');
  await expect(page.getByLabel('GST registration number')).not.toHaveValue('');
  await expect(pill(page)).toHaveText('Shop server connected');

  // A second PC that nobody is signed in on.
  const otherPc = await browser.newContext();
  const counter = await otherPc.newPage();
  await counter.goto('/');
  await counter.getByRole('button', { name: 'PC-1', exact: true }).click();
  await expect(counter.getByRole('button', { name: /^Owner / })).toBeVisible();

  try {
    await databaseDown();

    await expect(pill(page)).toHaveText('Database not connected', { timeout: 15_000 });

    // The owner goes to the Terminal and comes back a while later; then opens another tab.
    await page.waitForTimeout(31_000);
    await switchAwayAndBack(page);
    await switchAwayAndBack(counter);
    await page.getByRole('navigation', { name: 'Settings sections' }).getByText('Tax').click();
    await page.waitForTimeout(3_000);
    // Still signed in: the database being away is not a sign-out.
    await expect(mainMenu(page)).toBeVisible();
    await expect(signInHeading(page)).toHaveCount(0);
    await expect(pill(page)).toHaveText('Database not connected');

    await databaseUp();
  } finally {
    await databaseUp(); // never leave it switched off, even when the test fails
  }

  // No reload: the pill turns green and the screens fill in again by themselves.
  await expect(pill(page)).toHaveText('Shop server connected', { timeout: 15_000 });
  await expect(page.getByRole('cell', { name: /5(\.00)?%/ }).first()).toBeVisible({
    timeout: 10_000,
  });
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByText('Business & invoice')
    .click();
  await expect(page.getByLabel('GST registration number')).not.toHaveValue('');
  await expect(counter.getByRole('button', { name: /^Owner / })).toBeVisible({ timeout: 15_000 });
  await otherPc.close();
});
