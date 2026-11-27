import { expect, test } from '@playwright/test';
import { E2E_WEB_PORT, lanAddress, OWNER, pill, signIn } from './helpers.js';

/**
 * Owner bug report 3 (Phase 03): a phone on the same Wi-Fi opened http://<Mac IP>:5173 and saw
 * nothing. The app — screens and API — must work through this computer's network address.
 */
const ip = lanAddress();

test.describe('through the network address (another PC or a phone on the same Wi-Fi)', () => {
  test.skip(!ip, 'This computer has no network address (not connected to Wi-Fi or a network).');

  test('the API answers through http://<network address>/api', async ({ request }) => {
    const res = await request.get(`http://${ip}:${E2E_WEB_PORT}/api/health`);
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ database: 'connected' });
  });

  test('the app opens and signs in through http://<network address>', async ({ page }) => {
    await signIn(page, OWNER, `http://${ip}:${E2E_WEB_PORT}/`);
    expect(new URL(page.url()).hostname).toBe(ip);
    await expect(pill(page)).toHaveText('Shop server connected');
  });

  test('a phone-sized screen shows the sign-in screen, never a blank page', async ({ browser }) => {
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await phone.newPage();
    await page.goto(`http://${ip}:${E2E_WEB_PORT}/`);
    await expect(
      page
        .getByRole('heading', { name: 'Which computer is this?' })
        .or(page.getByRole('heading', { name: 'Who is signing in?' })),
    ).toBeVisible();
    await phone.close();
  });
});
