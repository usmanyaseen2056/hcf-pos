import { expect, test } from '@playwright/test';
import {
  mainMenu,
  openSettingsTab,
  OWNER,
  pill,
  runPnpm,
  signIn,
  signInHeading,
  switchAwayAndBack,
} from './helpers.js';

/**
 * Owner test step 7 (Phase 03): "pnpm db:down", then "pnpm db:up", while the app is open.
 * Both commands must finish cleanly; the pill turns red, then green again; nobody is signed out;
 * and every screen recovers by itself — no reload, no restart of "pnpm dev".
 * This really stops the development database for about a minute (it is started again at the end).
 */
test('pnpm db:down / db:up: the pill turns red then green, and the app recovers by itself', async ({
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
    const down = runPnpm('db:down');
    expect(down.status, down.output).toBe(0);
    expect(down.seconds).toBeLessThan(60);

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

    const up = runPnpm('db:up');
    expect(up.status, up.output).toBe(0);
    expect(up.seconds).toBeLessThan(90);
  } finally {
    runPnpm('db:up'); // never leave the database stopped, even when the test fails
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
