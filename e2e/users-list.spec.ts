import { expect, test, type Page } from '@playwright/test';
import { mainMenu, openSettingsTab, OWNER, signIn, signInHeading } from './helpers.js';

/**
 * Owner bug report 2 (Phase 03): a new user did not appear in the users table until a reload.
 * Every change on the Users screen must show straight away — in the table, the top bar (your own
 * name), the Activity log and the sign-in tiles (also on another PC), with no reload.
 * Users made here are made inactive at the end, so they do not clutter the sign-in tiles.
 */

const row = (page: Page, text: string) =>
  page.getByRole('row').filter({ has: page.getByText(text, { exact: true }) });

async function addUser(page: Page, fullName: string, username: string) {
  const form = page.getByRole('region', { name: 'Add user' });
  await form.getByLabel('Full name').fill(fullName);
  await form.getByLabel('User name (for signing in)').fill(username);
  await form.getByLabel('Temporary password').fill('welcome-2026');
  await form.getByRole('button', { name: 'Create user' }).click();
  await expect(form.getByRole('status')).toHaveText('Saved.');
}

test('the users table updates straight away after add, edit, reset, lock/unlock, inactive and active', async ({
  page,
  request,
}) => {
  const tag = `${Date.now() % 1_000_000}`;
  const username = `e2e${tag}`;
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Users & permissions');

  // Add → the new row is there, no reload.
  await addUser(page, `E2E Person ${tag}`, username);
  await expect(row(page, `E2E Person ${tag}`)).toBeVisible();

  // Edit the name → the row changes.
  await row(page, `E2E Person ${tag}`).getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('region', { name: `Edit E2E Person ${tag}` });
  await edit.getByLabel('Full name').fill(`E2E Renamed ${tag}`);
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(row(page, `E2E Renamed ${tag}`)).toBeVisible();

  // Reset password → "Must change password" appears.
  const editRenamed = page.getByRole('region', { name: `Edit E2E Renamed ${tag}` });
  await editRenamed.getByLabel('Reset password (temporary)').fill('another-2026');
  await editRenamed.getByRole('button', { name: 'Reset' }).click();
  await expect(row(page, `E2E Renamed ${tag}`)).toContainText('Must change password');

  // Locked by 5 wrong passwords on another PC → the Owner unlocks it here.
  for (let i = 0; i < 5; i++) {
    await request.post('/api/auth/sign-in', {
      headers: { 'X-HCF-Request': '1' },
      data: { username, password: 'wrong-password' },
    });
  }
  await openSettingsTab(page, 'Tax');
  await openSettingsTab(page, 'Users & permissions');
  await expect(row(page, `E2E Renamed ${tag}`)).toContainText('Locked');
  await row(page, `E2E Renamed ${tag}`).getByRole('button', { name: 'Edit' }).click();
  await editRenamed.getByRole('button', { name: 'Unlock account' }).click();
  await expect(row(page, `E2E Renamed ${tag}`)).toContainText('Active');

  // Make inactive, then active again.
  await editRenamed.getByRole('button', { name: 'Make inactive' }).click();
  await expect(row(page, `E2E Renamed ${tag}`)).toContainText('Inactive');
  await editRenamed.getByRole('button', { name: 'Make active again' }).click();
  await expect(row(page, `E2E Renamed ${tag}`)).toContainText('Active');

  // The Activity log already lists the new user.
  await openSettingsTab(page, 'Activity log');
  await expect(page.getByRole('cell', { name: 'User added' }).first()).toBeVisible();
  await expect(page.getByText(`username: ${username}`)).toBeVisible();

  // Tidy up: inactive users are not on the sign-in screen.
  await openSettingsTab(page, 'Users & permissions');
  await row(page, `E2E Renamed ${tag}`).getByRole('button', { name: 'Edit' }).click();
  await editRenamed.getByRole('button', { name: 'Make inactive' }).click();
  await expect(row(page, `E2E Renamed ${tag}`)).toContainText('Inactive');
});

test('editing your own user changes the name in the top bar straight away', async ({ page }) => {
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Users & permissions');
  const ownerRow = page.getByRole('row').filter({ hasText: /^Owner\s*owner/ });
  const topBar = page.getByRole('banner');
  try {
    await ownerRow.getByRole('button', { name: 'Edit' }).click();
    const edit = page.getByRole('region', { name: 'Edit Owner' });
    await edit.getByLabel('Full name').fill('Owner Renamed');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(topBar.getByText('Owner Renamed', { exact: true })).toBeVisible();
  } finally {
    // Put the demo name back.
    const edit = page.getByRole('region', { name: /^Edit Owner/ });
    await edit.getByLabel('Full name').fill('Owner');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(topBar.getByText('Owner', { exact: true })).toBeVisible();
  }
});

test('the sign-in screen on another PC shows a new user without reloading', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  // Another PC, sitting on the sign-in screen.
  const otherPc = await browser.newContext();
  const counter = await otherPc.newPage();
  await counter.goto('/');
  await counter.getByRole('button', { name: 'PC-1', exact: true }).click();
  await expect(signInHeading(counter)).toBeVisible();

  const tag = `${Date.now() % 1_000_000}`;
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Users & permissions');
  await addUser(page, `E2E Tile ${tag}`, `e2etile${tag}`);
  await expect(counter.getByRole('button', { name: new RegExp(`^E2E Tile ${tag}`) })).toBeVisible({
    timeout: 45_000,
  });

  // Made inactive → the tile goes away again, still no reload.
  await row(page, `E2E Tile ${tag}`).getByRole('button', { name: 'Edit' }).click();
  await page
    .getByRole('region', { name: `Edit E2E Tile ${tag}` })
    .getByRole('button', { name: 'Make inactive' })
    .click();
  await expect(counter.getByRole('button', { name: new RegExp(`^E2E Tile ${tag}`) })).toHaveCount(
    0,
    { timeout: 45_000 },
  );
  await expect(mainMenu(page)).toBeVisible();
  await otherPc.close();
});
