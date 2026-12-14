/**
 * A fresh install (base data only, no users): the setup asks for the Owner, the shop details, the
 * logo and the first invoice number, and the shop can be used straight away. Runs last: it empties
 * the browser tests' own database.
 */
import { deflateSync, crc32 } from 'node:zlib';
import { expect, test } from '@playwright/test';

/** A small real PNG (8 × 8, gold). */
function png(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(8);
    out.writeUInt32BE(data.length, 0);
    out.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([out.subarray(0, 4), body, out.subarray(4)]);
  };
  const head = Buffer.from([0, 0, 0, 8, 0, 0, 0, 8, 8, 2, 0, 0, 0]);
  const row = Buffer.from([0, ...Array.from({ length: 8 }, () => [200, 160, 60]).flat()]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 8 }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('first-run setup: Owner, shop details, logo, first invoice number', async ({
  page,
  request,
}) => {
  const reset = await request.post('http://127.0.0.1:3199/database/reset-fresh', {
    timeout: 60_000,
  });
  expect(reset.ok()).toBe(true);

  await page.goto('/');
  await expect(page.getByRole('heading', { name: '2. Shop details' })).toBeVisible();
  const invoiceNumber = page.getByLabel('The first invoice gets this number');
  await expect(invoiceNumber).toHaveValue('185');

  await page.getByLabel('Owner full name').fill('Shop Owner');
  await page.getByLabel('Sign-in name').fill('owner');
  await page.getByLabel('Password (at least 8 characters)').fill('Owner-pass-2026');
  await page.getByLabel('Address', { exact: true }).fill('1 Test Street');
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Please fill in: GST registration number, Postal code.',
  );

  await page.getByLabel('GST registration number').fill('123456789 RT0001');
  await page.getByLabel('Postal code').fill('T2X 0A1');
  await page.getByLabel('Email (optional)').fill('shop@example.com');
  await page.getByLabel('Website (optional)').fill('www.example.com');
  await page
    .getByLabel(/^Logo/)
    .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png() });
  await invoiceNumber.fill('5001');
  await page.screenshot({ path: test.info().outputPath('setup.png'), fullPage: true });
  await page.getByRole('button', { name: 'Finish setup' }).click();

  // Signed in already; the details, the logo and the number are in Settings.
  await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
  await page.goto('/settings/business');
  await expect(page.getByLabel('GST registration number')).toHaveValue('123456789 RT0001');
  await expect(page.getByLabel('Website')).toHaveValue('www.example.com');
  await expect(page.getByAltText('Current logo', { exact: true })).toBeVisible();
  await expect(page.getByText('5001', { exact: true })).toBeVisible();
});
