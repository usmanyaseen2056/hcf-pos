import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { AYESHA, OWNER, signIn, signOut } from './helpers.js';

/**
 * Phase 10 — the owner's checklist 1 and 3 clicked through: connect Google Drive (the browser tests
 * use a folder on this computer in place of Drive: same screens, no Google account needed), set the
 * backup password, "Back up now" → the file is in the backup folder and in "Drive", "Upload now" →
 * the report files are there too, and a Cashier cannot open any of it. Checklist 2 (offline) and 4
 * (restore) are covered by apps/api/test/backup.test.ts.
 */
test.setTimeout(180_000);

const DRIVE = path.join(
  process.cwd(),
  'apps',
  'api',
  'e2e-backups',
  'google-drive',
  'Home Comfort POS',
);
const BACKUPS = path.join(process.cwd(), 'apps', 'api', 'e2e-backups', 'backups');

test.beforeAll(async ({ request }) => {
  const r = await request.post('http://127.0.0.1:3199/database/reset-sample');
  expect(r.ok()).toBe(true);
});

const id = (page: Page, testId: string) => page.getByTestId(testId);
const files = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : []);

test('10 checklist: connect Drive, backup password, Back up now, Upload now, Cashier refused', async ({
  page,
}) => {
  await signIn(page, OWNER);

  // 1. Settings → Google Drive → Connect: a code to type at google.com/device; then connected.
  await page.goto('/settings/drive');
  await id(page, 'drive-connect').click();
  await expect(id(page, 'drive-code')).toHaveText('TEST-CODE');
  await expect(id(page, 'drive-account')).toHaveText(
    'owner@example.com (folder on this computer)',
    {
      timeout: 15_000,
    },
  );
  await expect(id(page, 'drive-message')).toContainText('Connected to');

  // Backup password (twice), so backups are locked before they leave the shop.
  await page.goto('/settings/backup');
  await id(page, 'backup-password').fill('Calgary-shop-2026');
  await id(page, 'backup-password-confirm').fill('Calgary-shop-2026');
  await id(page, 'backup-password-save').click();
  await expect(id(page, 'backup-password-status')).toContainText('Backups are locked with it');

  // 3. Back up now → in the backup folder on the main PC and queued for Drive, then uploaded.
  await id(page, 'backup-now').click();
  await expect(id(page, 'backup-result')).toContainText('being copied to Google Drive', {
    timeout: 60_000,
  });
  const made = (await id(page, 'backup-result').innerText()).match(/HCF-backup-[\d-]+\.hcfbak/)![0];
  expect(files(path.join(BACKUPS, 'daily'))).toContain(made);
  await expect.poll(() => files(path.join(DRIVE, 'Backups')), { timeout: 30_000 }).toContain(made);
  await page.reload();
  await expect(page.getByRole('table', { name: 'Backup history' })).toContainText('Uploaded');

  // Upload now: the reports (PDF + Excel) and the Re-stock list are in the Drive folder.
  await page.goto('/settings/drive');
  await id(page, 'drive-upload-now').click();
  await expect(id(page, 'drive-message')).toHaveText('Everything is uploaded.', {
    timeout: 60_000,
  });
  await expect(id(page, 'drive-queue')).toHaveText('Nothing');
  for (const folder of ['Reports/Daily', 'Reports/Weekly', 'Reports/Monthly', 'Re-stock']) {
    const here = files(path.join(DRIVE, ...folder.split('/')));
    expect(here.filter((f) => f.endsWith('.pdf')).length, folder).toBeGreaterThan(0);
    expect(here.filter((f) => f.endsWith('.xlsx')).length, folder).toBeGreaterThan(0);
  }
  // Again → the same files replaced, no copies.
  const before = files(path.join(DRIVE, 'Reports', 'Daily'));
  await id(page, 'drive-upload-now').click();
  await expect(id(page, 'drive-message')).toHaveText('Everything is uploaded.', {
    timeout: 60_000,
  });
  expect(files(path.join(DRIVE, 'Reports', 'Daily'))).toEqual(before);

  // The Owner dashboard shows the backup status.
  await page.goto('/owner');
  await expect(id(page, 'owner-attention')).toContainText('Last backup today');

  // The Cashier: no Backup or Drive settings, and the API refuses too.
  await signOut(page);
  await signIn(page, AYESHA);
  await page.goto('/settings/backup');
  await expect(page.getByText('Access refused')).toBeVisible();
  expect((await page.request.get('/api/backup')).status()).toBe(403);
  expect(
    (await page.request.post('/api/backup/run', { headers: { 'X-HCF-Request': '1' } })).status(),
  ).toBe(403);
});
