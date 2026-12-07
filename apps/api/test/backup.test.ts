/**
 * Phase 10 through the API: backups (database + data folder, encrypted with the Owner's backup
 * password), the Google Drive upload queue (with the folder stand-in for Drive: offline → queued,
 * online → uploaded, uploading again replaces, never copies), the dashboard alerts, and the
 * automated restore test: a backup restored into a FRESH database and data folder gives back the
 * data, a product photo and the logo, byte for byte.
 */
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BackupStatusService } from '../src/backup/backup-status.service.js';
import { BackupService } from '../src/backup/backup.service.js';
import { BackupFileError } from '../src/backup/backup-file.js';
import { FolderDrive } from '../src/backup/drive-client.js';
import { DRIVE_BACKEND, DriveService } from '../src/backup/drive.service.js';
import { findPgTools, withDatabase } from '../src/backup/pg-tools.js';
import { restoreBackup, RestoreRefused } from '../src/backup/restore.js';
import { loadConfig } from '../src/config.js';
import {
  APP_HEADER,
  MINUTE,
  signIn,
  startTestApp,
  TestClock,
  type TestApp,
} from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let maria: ReturnType<TestApp['browser']>;
let root: string;
let dirs: { data: string; backups: string; secrets: string; drive: string; usb: string };
let sourceUrl: string;
let restoredUrl: string;

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const PASSWORD = 'Calgary-shop-2026';

const get = (agent: ReturnType<TestApp['browser']>, url: string) => agent.get(url).set(APP_HEADER);
const post = (agent: ReturnType<TestApp['browser']>, url: string, body: object = {}) =>
  agent.post(url).set(APP_HEADER).send(body);

async function filesUnder(dir: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(d: string, rel: string) {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory()) await walk(join(d, e.name), `${rel}${e.name}/`);
      else out.push(`${rel}${e.name}`);
    }
  }
  await walk(dir, '');
  return out.sort();
}

beforeAll(async () => {
  sourceUrl = await useOwnTestDatabase('backup');
  restoredUrl = withDatabase(sourceUrl, 'hcf_pos_backup_restored_test');
  root = await mkdtemp(join(tmpdir(), 'hcf-backup-'));
  dirs = {
    data: join(root, 'data'),
    backups: join(root, 'backups'),
    secrets: join(root, 'secrets'),
    drive: join(root, 'google-drive'),
    usb: join(root, 'usb'),
  };
  t = await startTestApp({
    clock: new TestClock('2026-12-03T17:00:00Z'), // Thursday 11:00 in Calgary
    config: {
      DATABASE_URL: sourceUrl,
      DATA_DIR: dirs.data,
      BACKUP_DIR: dirs.backups,
      SECRETS_DIR: dirs.secrets,
      DRIVE_MODE: 'folder',
      DRIVE_FOLDER: dirs.drive,
    },
  });
  owner = t.browser();
  maria = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(maria, 'maria', 'maria123');
});

afterAll(async () => {
  await t?.close();
  const admin = new pg.Client({ connectionString: withDatabase(sourceUrl, 'postgres') });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS hcf_pos_backup_restored_test WITH (FORCE)');
  await admin.end();
  await rm(root, { recursive: true, force: true });
  process.env.DATABASE_URL = sharedDatabase;
});

const backend = () => t.app.get<FolderDrive>(DRIVE_BACKEND);
const drive = () => t.app.get(DriveService);
const alerts = async () =>
  (await t.app.get(BackupStatusService).status()).alerts.map((a) => a.text);

describe('who may', () => {
  it('only the Owner (Settings permission): Maria and the API both refuse', async () => {
    for (const [method, url] of [
      ['get', '/api/backup'],
      ['post', '/api/backup/run'],
      ['post', '/api/backup/password'],
      ['get', '/api/drive'],
      ['post', '/api/drive/connect'],
      ['post', '/api/drive/upload-now'],
    ] as const)
      expect((await maria[method](url).set(APP_HEADER).send({})).status, url).toBe(403);
  });
});

describe('backups', () => {
  let productId = '';

  it('a product photo and the logo go in the data folder', async () => {
    expect(
      (await owner.post('/api/settings/logo').set(APP_HEADER).attach('logo', PNG, 'logo.png'))
        .status,
    ).toBe(201);
    productId = (
      await t.prisma.product.findFirstOrThrow({ where: { name: { startsWith: 'Milano' } } })
    ).id;
    const r = await owner
      .post(`/api/products/${productId}/photo`)
      .set(APP_HEADER)
      .attach('photo', PNG, 'milano.png');
    expect(r.status).toBe(201);
    expect((await filesUnder(dirs.data)).length).toBe(2);
  });

  it('no backup yet: the dashboard says so; no password yet: a plain backup, kept on the PC only', async () => {
    expect(await alerts()).toEqual(
      expect.arrayContaining([
        'No backup has been made yet — press "Back up now"',
        'Set a backup password: backups are then locked and copied to Google Drive',
        'Google Drive is not connected: reports and backups stay on the main PC only',
      ]),
    );
    const r = await post(owner, '/api/backup/run');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      fileName: 'HCF-backup-2026-12-03-1100.hcfbak',
      encrypted: false,
      queuedForDrive: false,
    });
    expect(await filesUnder(dirs.backups)).toEqual([
      'daily/HCF-backup-2026-12-03-1100.hcfbak',
      'monthly/HCF-backup-2026-12-monthly.hcfbak',
    ]);
  });

  it('the backup password: checked twice, never stored or logged', async () => {
    expect(
      (await post(owner, '/api/backup/password', { password: 'short', confirm: 'short' })).status,
    ).toBe(400);
    expect(
      (await post(owner, '/api/backup/password', { password: PASSWORD, confirm: `${PASSWORD}x` }))
        .status,
    ).toBe(400);
    const r = await post(owner, '/api/backup/password', { password: PASSWORD, confirm: PASSWORD });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ passwordSet: true, passwordNeedsRetyping: false });
    const row = await t.prisma.backupSettings.findUniqueOrThrow({ where: { id: 1 } });
    expect(JSON.stringify(row)).not.toContain(PASSWORD);
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'BACKUP_PASSWORD_SET' },
    });
    expect(
      JSON.stringify(log, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v)),
    ).not.toContain(PASSWORD);
  });

  it('settings: closing time and an optional USB folder', async () => {
    expect(
      (await owner.put('/api/backup/settings').set(APP_HEADER).send({ closingTime: '25:00' }))
        .status,
    ).toBe(400);
    expect(
      (
        await owner
          .put('/api/backup/settings')
          .set(APP_HEADER)
          .send({ closingTime: '21:00', usbFolder: 'relative' })
      ).status,
    ).toBe(422);
    const r = await owner
      .put('/api/backup/settings')
      .set(APP_HEADER)
      .send({ closingTime: '21:00', usbFolder: dirs.usb });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ closingTime: '21:00', usbFolder: dirs.usb });
  });
});

describe('Google Drive (the folder stand-in)', () => {
  it('connect: a code to type at google.com/device; the token is kept locked, never shown', async () => {
    const start = await post(owner, '/api/drive/connect');
    expect(start.body).toMatchObject({
      userCode: 'TEST-CODE',
      verificationUrl: 'https://www.google.com/device',
    });
    const check = await post(owner, '/api/drive/connect/check');
    expect(check.body).toMatchObject({
      status: 'connected',
      account: 'owner@example.com (folder on this computer)',
    });
    const status = await get(owner, '/api/drive');
    expect(status.body).toMatchObject({ connected: true, needsReconnect: false, queue: 0 });
    expect(JSON.stringify(status.body)).not.toContain('folder-refresh-token');
    const row = await t.prisma.driveConnection.findUniqueOrThrow({ where: { id: 1 } });
    expect(row.refreshTokenEnc).not.toContain('folder-refresh-token');
    expect(await t.prisma.activityLog.count({ where: { action: 'DRIVE_CONNECTED' } })).toBe(1);
  });

  it('checklist 2: offline, the shop works and uploads wait; back online they all go, no duplicates', async () => {
    backend().offline = true;
    // The shop keeps working: a write that matters, while Google cannot be reached.
    const category = await t.prisma.expenseCategory.findFirstOrThrow({
      where: { name: 'Store purchase' },
    });
    const expense = await post(owner, '/api/expenses', {
      date: '2026-12-03',
      categoryId: category.id,
      amountTotal: '27.35',
      gstAmount: '1.30',
      paidWith: 'CARD',
    });
    expect(expense.status).toBe(201);

    const now = await post(owner, '/api/drive/upload-now');
    expect(now.status).toBe(200);
    expect(now.body).toMatchObject({ queued: 10, queue: 10 });
    expect(now.body.lastError).toContain('No connection');

    // Back up now (encrypted, password set): in the backup folder, on the USB folder, and queued.
    t.clock.advance(MINUTE);
    const b = await post(owner, '/api/backup/run');
    await drive().processQueue(); // the one "Back up now" started: a second failed try
    expect(b.body).toMatchObject({
      fileName: 'HCF-backup-2026-12-03-1101.hcfbak',
      encrypted: true,
      queuedForDrive: true,
      usbError: null,
    });
    expect(await filesUnder(dirs.usb)).toEqual(['daily/HCF-backup-2026-12-03-1101.hcfbak']);
    expect((await get(owner, '/api/drive')).body.queue).toBe(11);

    // Still offline: each try waits longer (1, 2, 4 … minutes).
    t.clock.advance(2 * MINUTE);
    await drive().processQueue();
    const first = await t.prisma.outboxEvent.findFirstOrThrow({
      where: { entity: 'DriveUpload' },
      orderBy: { id: 'asc' },
    });
    expect(first.attempts).toBe(3);
    expect(first.nextAttemptAt!.getTime() - t.clock.now().getTime()).toBe(4 * MINUTE);
    expect(await filesUnder(dirs.drive)).toEqual([]);

    // Internet back: at the next try, everything is uploaded.
    backend().offline = false;
    t.clock.advance(5 * MINUTE);
    await drive().processQueue();
    expect((await get(owner, '/api/drive')).body).toMatchObject({ queue: 0, lastError: null });
    const uploaded = await filesUnder(dirs.drive);
    expect(uploaded).toEqual([
      'Home Comfort POS/Backups/HCF-backup-2026-12-03-1101.hcfbak',
      'Home Comfort POS/Re-stock/2026-12-03 Re-stock list.pdf',
      'Home Comfort POS/Re-stock/2026-12-03 Re-stock list.xlsx',
      'Home Comfort POS/Reports/Daily/2026-12-03 Daily sales.pdf',
      'Home Comfort POS/Reports/Daily/2026-12-03 Daily sales.xlsx',
      'Home Comfort POS/Reports/Monthly/2026-12 Expenses & net profit.pdf',
      'Home Comfort POS/Reports/Monthly/2026-12 Expenses & net profit.xlsx',
      'Home Comfort POS/Reports/Monthly/2026-12 Monthly report.pdf',
      'Home Comfort POS/Reports/Monthly/2026-12 Monthly report.xlsx',
      'Home Comfort POS/Reports/Weekly/2026-11-30 to 2026-12-06 Weekly sales.pdf',
      'Home Comfort POS/Reports/Weekly/2026-11-30 to 2026-12-06 Weekly sales.xlsx',
    ]);
    // The report files were made for the upload only: none left behind.
    expect(await filesUnder(join(dirs.backups, 'uploads'))).toEqual([]);

    // An hour later: the same reports again → the same files, replaced (no copies).
    t.clock.advance(60 * MINUTE);
    await signIn(owner, 'owner', 'owner123'); // the screen locked meanwhile (10 idle minutes)
    const before = await t.prisma.driveFile.count();
    const again = await post(owner, '/api/drive/upload-now');
    expect(again.body).toMatchObject({ queue: 0 });
    expect(await filesUnder(dirs.drive)).toEqual(uploaded);
    expect(await t.prisma.driveFile.count()).toBe(before);
  });

  it('each report file says when it was made', async () => {
    const xlsx = await readFile(
      join(dirs.drive, 'Home Comfort POS/Reports/Daily/2026-12-03 Daily sales.xlsx'),
    );
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx as unknown as ArrayBuffer);
    const text: string[] = [];
    wb.worksheets[0]!.eachRow((row) => text.push((row.values as unknown[]).join(' ')));
    expect(text.join('\n')).toContain('Made 2026-12-03 12:08 by the main PC (automatic upload)');
  });

  it('the Owner dashboard: last backup, no alerts about Drive', async () => {
    const a = await alerts();
    expect(a).toContain(
      'Last backup today 11:01 am · ' + a.find((x) => x.startsWith('Last backup'))!.split(' · ')[1],
    );
    expect(a.some((x) => x.includes('Google Drive'))).toBe(false);
    expect(a.some((x) => x.includes('backup password'))).toBe(false);
  });
});

describe('closing time, catch-up and the missed-backup alert', () => {
  it('the PC was off at closing: next morning the backup is "missed", then made at once', async () => {
    t.clock.set('2026-12-04T16:30:00Z'); // Friday 10:30; nothing since Thursday 11:01
    expect(
      (await alerts()).some((a) =>
        a.startsWith('Backup missed: the last good backup was yesterday 11:01 am'),
      ),
    ).toBe(true);
    expect(await t.app.get(BackupService).catchUp()).toBe(true);
    expect(await alerts()).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^Backup missed/)]),
    );
    expect(await t.app.get(BackupService).catchUp()).toBe(false); // done for today
    await drive().processQueue();
    expect(await filesUnder(join(dirs.drive, 'Home Comfort POS/Backups'))).toEqual([
      'HCF-backup-2026-12-03-1101.hcfbak',
      'HCF-backup-2026-12-04-1030.hcfbak',
    ]);
  });
});

describe('the restore test (database + data folder into a fresh database and folder)', () => {
  let file = '';
  const restoredData = () => join(root, 'restored-data');

  it('wrong password → refused, nothing touched; a changed file → refused', async () => {
    file = join(dirs.backups, 'daily', 'HCF-backup-2026-12-04-1030.hcfbak');
    const tools = await findPgTools(loadConfig());
    const opts = { file, databaseUrl: restoredUrl, dataDir: restoredData(), tools, replace: false };
    await expect(restoreBackup({ ...opts, password: 'wrong' })).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    await expect(stat(restoredData())).rejects.toThrow();
    const bytes = await readFile(file);
    bytes[bytes.length - 100] = bytes[bytes.length - 100]! ^ 1;
    const bad = join(root, 'changed.hcfbak');
    await import('node:fs/promises').then((fs) => fs.writeFile(bad, bytes));
    await expect(restoreBackup({ ...opts, file: bad, password: PASSWORD })).rejects.toBeInstanceOf(
      BackupFileError,
    );
  });

  it('restores: the same data, the product photo and the logo', async () => {
    const tools = await findPgTools(loadConfig());
    const lines: string[] = [];
    const manifest = await restoreBackup({
      file,
      password: PASSWORD,
      databaseUrl: restoredUrl,
      dataDir: restoredData(),
      tools,
      replace: false,
      say: (l) => lines.push(l),
    });
    expect(manifest).toMatchObject({ format: 1, kind: 'DAILY', dataFiles: 2 });
    expect(lines.at(-1)).toBe('Done.');

    const db = new pg.Client({ connectionString: restoredUrl });
    await db.connect();
    try {
      const count = async (table: string) =>
        Number((await db.query(`SELECT count(*) AS n FROM "${table}"`)).rows[0].n);
      for (const table of [
        'Product',
        'Customer',
        'Invoice',
        'Expense',
        'User',
        'ActivityLog',
      ] as const) {
        const here = await t.prisma.$queryRawUnsafe<{ n: bigint }[]>(
          `SELECT count(*) AS n FROM "${table}"`,
        );
        // The activity log goes on after the backup (this test's own sign-ins): at least as many.
        if (table === 'ActivityLog') expect(await count(table)).toBeGreaterThan(0);
        else expect(await count(table), table).toBe(Number(here[0]!.n));
      }
      const expense = await db.query(
        `SELECT "amountTotal"::text AS a FROM "Expense" WHERE "amountTotal" = 27.35`,
      );
      expect(expense.rows).toEqual([{ a: '27.35' }]);
      const logo = await db.query(
        `SELECT a."storagePath" FROM "BusinessSettings" b JOIN "Asset" a ON a.id = b."logoAssetId"`,
      );
      const photo = await db.query(
        `SELECT a."storagePath" FROM "Product" p JOIN "Asset" a ON a.id = p."mainImageId" WHERE p.id = $1`,
        [
          (await t.prisma.product.findFirstOrThrow({ where: { name: { startsWith: 'Milano' } } }))
            .id,
        ],
      );
      for (const r of [logo.rows[0], photo.rows[0]] as { storagePath: string }[]) {
        const restored = await readFile(join(restoredData(), ...r.storagePath.split('/')));
        const original = await readFile(join(dirs.data, ...r.storagePath.split('/')));
        expect(restored.equals(original)).toBe(true);
      }
    } finally {
      await db.end();
    }
  }, 120_000);

  it('never overwrites by accident: an existing database needs --replace; the old data folder is kept', async () => {
    const tools = await findPgTools(loadConfig());
    const opts = {
      file,
      password: PASSWORD,
      databaseUrl: restoredUrl,
      dataDir: restoredData(),
      tools,
    };
    await expect(restoreBackup({ ...opts, replace: false })).rejects.toBeInstanceOf(RestoreRefused);
    await restoreBackup({ ...opts, replace: true, now: new Date('2026-12-05T00:00:00Z') });
    const kept = (await readdir(root)).filter((n) => n.startsWith('restored-data.before-restore-'));
    expect(kept).toHaveLength(1);
  }, 120_000);
});

describe('disconnect', () => {
  it('the Owner disconnects Drive: nothing more is uploaded; the dashboard says so', async () => {
    await signIn(owner, 'owner', 'owner123');
    const r = await post(owner, '/api/drive/disconnect');
    expect(r.body).toEqual({ connected: false });
    expect(await t.prisma.driveFile.count()).toBe(0);
    expect(await alerts()).toContain(
      'Google Drive is not connected: reports and backups stay on the main PC only',
    );
  });
});
