import { expect, test } from '@playwright/test';
import { expectSaleLayout, mainMenu, OWNER, signIn } from './helpers.js';

/**
 * Client 2026-12-31: on New Sale the cart is on the LEFT, the products in the MIDDLE and the main
 * menu on the RIGHT, at 1366 × 768 and 1920 × 1080 without horizontal scroll. Every other screen
 * also has the menu on the right (client 2026-12-31, so the layout never jumps). (Edit invoice: e2e/sales11-edit-order.spec.ts.)
 */
for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  test(`New Sale at ${width} × ${height}: cart left, products middle, menu right`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await signIn(page, OWNER);
    await mainMenu(page).getByRole('link', { name: 'POS (New Sale)' }).click();
    await expect(page.getByRole('complementary', { name: 'Current sale' })).toBeVisible();
    await expect(page.locator('.tiles--products .tile').first()).toBeVisible();
    await expectSaleLayout(page);
    const dir = process.env.SCREENSHOT_DIR;
    if (dir) await page.screenshot({ path: `${dir}/pos-layout-${width}.png` });

    // Every other screen: the menu stays on the RIGHT too (client 2026-12-31, no jumping).
    for (const item of ['Customers', 'Inventory', 'Dashboard']) {
      await mainMenu(page).getByRole('link', { name: item }).click();
      await expect(page.locator('main')).toBeVisible();
      const menu = (await mainMenu(page).boundingBox())!;
      const main = (await page.locator('main').boundingBox())!;
      expect(main.x).toBe(0);
      expect(main.x + main.width).toBeLessThanOrEqual(menu.x);
      expect(Math.round(menu.x + menu.width)).toBe(width);
      const wide = await page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('.content, .main')].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      );
      expect(Math.max(...wide)).toBeLessThanOrEqual(0);
    }
  });
}
