/**
 * Calgary time never depends on the computer's own clock setting (CLAUDE.md rules 12, 16; Windows
 * laptop report 2026-12-20). Alberta keeps UTC−6 all year since its Official Time Act of 2026: the
 * clocks did not go back on 1 November 2026, so 20:47 UTC on 20 December 2026 is 14:47 in Calgary.
 * Everything below comes from the shop's time zone in Business settings (America/Edmonton) and the
 * time-zone data built into Node and PostgreSQL, never from Windows. The whole file runs twice, with
 * the server AND its database set to Asia/Karachi (UTC+5) and to America/Chicago (UTC−6 in winter).
 */
import { columnDay, localParts, shopDate, shopDateTime } from '@hcf/core';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dailyName, monthlyName } from '../src/backup/backup-plan.js';
import { whenText } from '../src/backup/backup-status.service.js';
import { BackupService } from '../src/backup/backup.service.js';
import { DocumentsService } from '../src/sales/documents/documents.service.js';
import { APP_HEADER, signIn, startTestApp, TestClock, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

/** Sunday 20 December 2026, 20:47 UTC = 14:47 in Calgary. */
const AFTERNOON = '2026-12-20T20:47:00Z';
/** Sunday 20 December 2026, 11:30 pm in Calgary = Monday 21 December, 05:30 UTC. */
const LATE = '2026-12-21T05:30:00Z';

const sharedDatabase = testDatabaseUrl();
const computerZone = process.env.TZ;

describe.each([
  ['Asia/Karachi', 'karachiclock', -300],
  ['America/Chicago', 'chicagoclock', 360],
])('Calgary time with the server set to %s', (zone, tag, offset) => {
  let t: TestApp;
  let owner: ReturnType<TestApp['browser']>;
  const get = (url: string) => owner.get(url).set(APP_HEADER);

  beforeAll(async () => {
    process.env.TZ = zone;
    const url = await useOwnTestDatabase(tag);
    const db = new pg.Client({ connectionString: url });
    await db.connect();
    await db.query(`ALTER DATABASE "${new URL(url).pathname.slice(1)}" SET timezone TO '${zone}'`);
    await db.end();
    t = await startTestApp({ clock: new TestClock(AFTERNOON) });
    owner = t.browser();
    expect((await signIn(owner, 'owner', 'owner123')).status).toBe(200);
  });
  afterAll(async () => {
    await t.close();
    process.env.DATABASE_URL = sharedDatabase;
    if (computerZone === undefined) delete process.env.TZ;
    else process.env.TZ = computerZone;
  });

  it('the test really runs in another time zone', async () => {
    expect(new Date(AFTERNOON).getTimezoneOffset()).toBe(offset);
    const [row] = await t.prisma.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') tz`;
    expect(row!.tz).toBe(zone);
    expect(await t.app.get(BackupService).timeZone()).toBe('America/Edmonton');
  });

  it('20:47 UTC on 2026-12-20 is 14:47 in Calgary', () => {
    const now = t.clock.now();
    expect(localParts(now, 'America/Edmonton')).toMatchObject({ hour: 14, minute: 47 });
    expect(shopDateTime(now, 'America/Edmonton')).toBe('2026-12-20 14:47');
    expect(shopDateTime(now)).toBe('2026-12-20 14:47'); // the default zone is Calgary too
    expect(whenText(now, now, 'America/Edmonton')).toBe('today 2:47 pm');
  });

  it('the backup made then is named 14:47', async () => {
    const tz = await t.app.get(BackupService).timeZone();
    expect(dailyName(t.clock.now(), tz)).toBe('HCF-backup-2026-12-20-1447.hcfbak');
    expect(monthlyName(t.clock.now(), tz)).toBe('HCF-backup-2026-12-monthly.hcfbak');
  });

  it('PostgreSQL also says 14:47 in Calgary', async () => {
    const [row] = await t.prisma.$queryRaw<{ local: string }[]>`
      SELECT to_char(timestamptz '2026-12-20 20:47:00+00' AT TIME ZONE 'America/Edmonton',
                     'YYYY-MM-DD HH24:MI') AS local`;
    expect(row!.local).toBe('2026-12-20 14:47');
  });

  it('an Excel list printed then shows 14:47', async () => {
    const res = await get('/api/reports/stock.xlsx')
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as ArrayBuffer);
    const cells: string[] = [];
    wb.worksheets[0]!.eachRow((row) => cells.push((row.values as unknown[]).slice(1).join(' | ')));
    const text = cells.join('\n');
    expect(text).toContain('2026-12-20 14:47');
    expect(text).not.toContain('2026-12-20 13:47');
    expect(text).not.toContain('2026-12-20 20:47');
  });

  it('a sale at 11:30 pm Calgary time is dated 20 December, not the 21st', async () => {
    t.clock.set(LATE);
    expect(shopDateTime(t.clock.now(), 'America/Edmonton')).toBe('2026-12-20 23:30');
    owner = t.browser();
    expect((await signIn(owner, 'owner', 'owner123')).status).toBe(200);
    const p = t.prisma;
    const sarah = await p.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } });
    const cushion = await p.sku.findUniqueOrThrow({ where: { code: 'ACC-CS-GLD' } });
    const r = await owner
      .post('/api/sales')
      .set(APP_HEADER)
      .send({
        customerId: sarah.id,
        lines: [
          { kind: 'ITEM', skuId: cushion.id, quantity: 1, discount: null, fulfilment: 'PICKUP' },
        ],
        billDiscount: null,
        deliveryCharge: '0',
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const id = r.body.id as string;

    const row = await p.invoice.findUniqueOrThrow({ where: { id } });
    expect(row.issuedAt.toISOString()).toBe('2026-12-21T05:30:00.000Z'); // stored in UTC
    expect(shopDate(row.issuedAt, 'America/Edmonton')).toBe('2026-12-20');
    expect(columnDay(row.paymentDueDate)).toBe('2026-12-20');
    expect((await get(`/api/invoices/${id}`)).body).toMatchObject({
      paymentDueDate: '2026-12-20',
    });

    const doc = await t.app.get(DocumentsService).html('invoice', id);
    expect(doc.html).toContain('December 20, 2026');
    expect(doc.html).not.toContain('December 21, 2026');

    expect((await get('/api/dashboard')).body).toMatchObject({ today: '2026-12-20' });
    const day = await get('/api/reports/sales?from=2026-12-20&to=2026-12-20');
    expect(day.body.totals.invoices).toBeGreaterThanOrEqual(1);
    const next = await get('/api/reports/sales?from=2026-12-21&to=2026-12-21');
    expect(next.body.totals).toMatchObject({ sales: '0.00', invoices: 0 });
  });
});
