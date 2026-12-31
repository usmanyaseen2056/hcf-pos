/// <reference lib="dom" />
import os from 'node:os';
import { expect, type Page } from '@playwright/test';

/** The shop's dates, the same helper the app uses (built by "pnpm install"). */
export { addDays, shopDate } from '../packages/core/dist/index.js';

/** Demo logins (pnpm db:seed). */
export const OWNER = { name: 'Owner', password: 'owner123' };
export const AYESHA = { name: 'Ayesha K.', password: 'ayesha123' };
export const BILAL = { name: 'Bilal R.', password: 'bilal123' };
export const MARIA = { name: 'Maria S.', password: 'maria123', pin: '2468' };

export const mainMenu = (page: Page) => page.getByRole('navigation', { name: 'Main menu' });
export const signInHeading = (page: Page) =>
  page.getByRole('heading', { name: 'Who is signing in?' });

/** On the sign-in screen: answer "Which computer is this?" if asked, tap the tile, sign in. */
export async function signInHere(page: Page, who: { name: string; password: string }) {
  await chooseComputer(page, 'PC-2');
  await page.getByRole('button', { name: new RegExp(`^${escape(who.name)} `) }).click();
  await page.getByLabel(/Password for/).fill(who.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(mainMenu(page)).toBeVisible();
}

/** "Which computer is this?" → choose one, until the sign-in tiles show. */
export async function chooseComputer(page: Page, name: 'PC-1' | 'PC-2' | 'PC-3') {
  const button = page.getByRole('button', { name, exact: true });
  await expect(button.or(signInHeading(page)).first()).toBeVisible();
  await expect(async () => {
    if (await button.isVisible()) await button.click();
    await expect(signInHeading(page)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

/** Open the app and sign in. */
export async function signIn(page: Page, who: { name: string; password: string }, url = '/') {
  await page.goto(url);
  await signInHere(page, who);
}

export async function signOut(page: Page) {
  await mainMenu(page).getByRole('button', { name: 'Sign out' }).click();
  await expect(signInHeading(page)).toBeVisible();
}

/** Click through the menu and the Settings tabs, as a person would. */
export async function openSettingsTab(page: Page, tab: string) {
  await mainMenu(page).getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByText(tab).click();
}

/** The status pill at the top right. */
export const pill = (page: Page) =>
  page.getByRole('status').filter({ hasText: /Shop server|Database|Checking/ });

/**
 * What Chrome on a Mac does when the Terminal window covers it and the person then comes back:
 * the page is hidden, then visible again (screens re-check their data at that moment).
 */
export async function switchAwayAndBack(page: Page) {
  await page.evaluate(async () => {
    const set = (state: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      window.dispatchEvent(new Event('visibilitychange'));
    };
    set('hidden');
    await new Promise((resolve) => setTimeout(resolve, 300));
    set('visible');
  });
}

/** The browser tests' database switch (see apps/api/test/support/e2e-stack.ts). */
async function databaseSwitch(state: 'down' | 'up') {
  const res = await fetch(`http://127.0.0.1:3199/database/${state}`, { method: 'POST' });
  if (!res.ok) throw new Error(`Database switch did not answer (${res.status}).`);
}

/** "The database stopped": the e2e API's connections are cut and new ones refused. */
export const databaseDown = () => databaseSwitch('down');
/** "The database is back". */
export const databaseUp = () => databaseSwitch('up');

/** The screens' port in the browser tests' own setup. */
export const E2E_WEB_PORT = 5174;

/** This computer's address on the shop network / Wi-Fi (what a phone or another PC types). */
export function lanAddress(): string | undefined {
  return Object.values(os.networkInterfaces())
    .flat()
    .find((a) => a && a.family === 'IPv4' && !a.internal)?.address;
}

function escape(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * New Sale and Edit invoice (client 2026-12-31): cart LEFT, products MIDDLE, main menu RIGHT,
 * nothing wider than the window.
 */
export async function expectSaleLayout(page: Page) {
  const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
  const cart = await box('.pos > .cart');
  const products = await box('.pos > .pos__products');
  const menu = await box('nav.sidebar');
  expect(cart.x + cart.width).toBeLessThanOrEqual(products.x);
  expect(products.x + products.width).toBeLessThanOrEqual(menu.x);
  expect(Math.round(menu.x + menu.width)).toBeLessThanOrEqual(page.viewportSize()!.width);
  // No horizontal scroll: not the window, not the page area beside the menu.
  const wide = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('.content, .main, .pos')].map(
      (el) => el.scrollWidth - el.clientWidth,
    ),
  );
  expect(Math.max(...wide)).toBeLessThanOrEqual(0);
}
