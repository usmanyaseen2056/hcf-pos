import { expect, test } from '@playwright/test';
import { openSettingsTab, OWNER, signIn } from './helpers.js';

/**
 * Owner test step 5 (Phase 03): change the GST number in Business & invoice, then see it in the
 * Activity log with who did it and before → after. The demo value is put back at the end.
 */
test('changing the GST number shows in the Activity log: who, and before → after', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Business & invoice');
  const gst = page.getByLabel('GST registration number');
  await expect(gst).not.toHaveValue('');
  const before = await gst.inputValue();
  const after = `12345 ${Date.now() % 100_000} RT0001`;

  try {
    await gst.fill(after);
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

    await openSettingsTab(page, 'Activity log');
    const entry = page.getByRole('row').filter({ hasText: `gstNumber: ${before} → ${after}` });
    await expect(entry).toBeVisible();
    await expect(entry).toContainText('Owner');
    await expect(entry).toContainText('PC-2');
    await expect(entry).toContainText('Settings');
  } finally {
    await openSettingsTab(page, 'Business & invoice');
    await gst.fill(before);
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  }
});

test('Business & invoice shows the client’s Terms & Conditions, editable', async ({ page }) => {
  await signIn(page, OWNER);
  await openSettingsTab(page, 'Business & invoice');
  const terms = page.getByLabel(/Terms & conditions/);
  await expect(terms).toBeEditable();
  await expect(terms).toHaveValue(
    /^TERMS & CONDITIONS – HOME COMFORT FURNITURE INC\.\n\nThank you for choosing Home Comfort Furniture![\s\S]+All sales are final\.[\s\S]+Calgary business!$/,
  );
  // The invoice note (client 2026-12-20): one line, editable.
  const note = page.getByLabel(/Invoice note/);
  await expect(note).toBeEditable();
  await expect(note).toHaveValue('Our delivery team will call you before delivery.');
});

test('a new install (no business details yet) starts with the Terms & Conditions', async ({
  page,
}) => {
  await signIn(page, OWNER);
  await page.route('**/api/settings/business', (route) => route.fulfill({ json: null }));
  await openSettingsTab(page, 'Business & invoice');
  await expect(page.getByLabel('GST registration number')).toHaveValue('');
  await expect(page.getByLabel(/Terms & conditions/)).toHaveValue(
    /All sales are final\.[\s\S]+Statutory consumer rights remain protected\.[\s\S]+Calgary business!$/,
  );
  await expect(page.getByLabel(/Invoice note/)).toHaveValue(
    'Our delivery team will call you before delivery.',
  );
});
