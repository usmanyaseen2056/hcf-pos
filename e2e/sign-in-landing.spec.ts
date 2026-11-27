import { expect, test } from '@playwright/test';
import {
  AYESHA,
  BILAL,
  mainMenu,
  openSettingsTab,
  OWNER,
  signIn,
  signInHeading,
  signInHere,
  signOut,
} from './helpers.js';

/**
 * Owner bug report 1 (Phase 03): after the Owner signed out from Settings > Users, Bilal signed in
 * and was shown the Owner's page ("only the Owner can do this"). After every sign-in a person
 * starts on their own Dashboard; only their own saved page, which they may open, is restored.
 */

test('after the Owner signs out from Settings, the next person lands on their own Dashboard', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Users & permissions');
  await expect(page).toHaveURL(/\/settings\/users$/);
  await signOut(page);

  await signInHere(page, BILAL);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Bilal');
  await expect(page.getByText('Access refused')).toHaveCount(0);
});

test('after signing out, even the same person starts again on the Dashboard', async ({ page }) => {
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Tax');
  await signOut(page);
  await signInHere(page, OWNER);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Owner');
});

test('when a session ends by itself, the same person returns to their page; anyone else goes to their Dashboard', async ({
  page,
  context,
}) => {
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Tax');
  await expect(page).toHaveURL(/\/settings\/tax$/);

  // The session ends without "Sign out" (04:00, or the Owner reset this person's password).
  await context.clearCookies();
  await page.reload();
  await expect(signInHeading(page)).toBeVisible();
  await signInHere(page, OWNER);
  await expect(page).toHaveURL(/\/settings\/tax$/);
  await expect(page.getByRole('heading', { name: 'GST rates' })).toBeVisible();

  // Same again, but a cashier is the next to sign in on this computer.
  await context.clearCookies();
  await page.reload();
  await signInHere(page, AYESHA);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ayesha');
  await expect(mainMenu(page).getByRole('link', { name: 'Settings' })).toHaveCount(0);
});
