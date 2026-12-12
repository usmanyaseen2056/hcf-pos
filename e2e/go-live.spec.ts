import { expect, test } from '@playwright/test';
import { OWNER, pill, signIn } from './helpers.js';

test.describe('go-live acceptance smoke', () => {
  test('health, sign-in and main screens are available', async ({ page, request }) => {
    const health = await request.get('/api/health');
    expect(health.status()).toBe(200);
    await expect
      .poll(async () => {
        const body = (await health.json()) as { database: string };
        return body.database;
      })
      .toBe('connected');

    await signIn(page, OWNER);
    await expect(pill(page)).toHaveText('Shop server connected');
    await page.getByRole('link', { name: 'Inventory' }).click();
    await expect(page).toHaveURL(/inventory/);
  });
});
