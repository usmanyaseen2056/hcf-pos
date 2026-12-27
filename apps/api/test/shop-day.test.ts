/**
 * 11:30 pm in the shop (reviewer 2026-12-13). In Calgary it is still Sunday 13 December; in UTC it
 * is already the 14th. Everything that takes, checks, saves or groups by a date must use the shop's
 * day. The whole file runs twice, with the server AND its database set to a time zone ahead of the
 * shop and one behind it, because the main PC's own setting must not matter (CLAUDE.md rules 12, 16).
 */
import { columnDay, dayColumn, shopDate } from '@hcf/core';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DocumentsService } from '../src/sales/documents/documents.service.js';
import { seedDemoSales } from '../src/seed/demo-sales.js';
import { APP_HEADER, signIn, startTestApp, TestClock, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const TODAY = '2026-12-13';
const YESTERDAY = '2026-12-12';
const TOMORROW = '2026-12-14';
/** Sunday 13 December 2026, 11:30 pm in Calgary (UTC−6 all year). */
const LATE = '2026-12-14T05:30:00Z';

const sharedDatabase = testDatabaseUrl();
const computerZone = process.env.TZ;

describe.each([
  ['Asia/Karachi', 'karachi', -300],
  ['Pacific/Honolulu', 'honolulu', 600],
])('11:30 pm in Calgary, the server set to %s', (zone, tag, offset) => {
  let t: TestApp;
  let owner: ReturnType<TestApp['browser']>;
  const ids = { sarah: '', cushion: '', showroom: '', warehouse: '', owner: '', prairie: '' };
  const post = (url: string, body: object) => owner.post(url).set(APP_HEADER).send(body);
  const get = (url: string) => owner.get(url).set(APP_HEADER);

  /** A cushion (45.99 + GST 2.30 = 48.29) for Sarah. */
  const sell = async () => {
    const r = await post('/api/sales', {
      customerId: ids.sarah,
      lines: [
        { kind: 'ITEM', skuId: ids.cushion, quantity: 1, discount: null, fulfilment: 'PICKUP' },
      ],
      billDiscount: null,
      deliveryCharge: '0',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string; total: string };
  };
  const sheetText = async (req: ReturnType<typeof get>) => {
    const res = await req.buffer(true).parse((r, done) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as ArrayBuffer);
    const cells: string[] = [];
    wb.worksheets[0]!.eachRow((row) => cells.push((row.values as unknown[]).slice(1).join(' | ')));
    return cells.join('\n');
  };

  beforeAll(async () => {
    process.env.TZ = zone;
    const url = await useOwnTestDatabase(`shopday${tag}`);
    const db = new pg.Client({ connectionString: url });
    await db.connect();
    await db.query(`ALTER DATABASE "${new URL(url).pathname.slice(1)}" SET timezone TO '${zone}'`);
    await db.end();
    t = await startTestApp({ clock: new TestClock(LATE) });
    owner = t.browser();
    expect((await signIn(owner, 'owner', 'owner123')).status).toBe(200);
    const p = t.prisma;
    ids.sarah = (await p.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
    ids.cushion = (await p.sku.findUniqueOrThrow({ where: { code: 'ACC-CS-GLD' } })).id;
    ids.showroom = (await p.location.findUniqueOrThrow({ where: { name: 'Showroom' } })).id;
    ids.warehouse = (await p.location.findUniqueOrThrow({ where: { name: 'Warehouse' } })).id;
    ids.owner = (await p.user.findUniqueOrThrow({ where: { username: 'owner' } })).id;
    ids.prairie = (
      await p.financeCompany.findFirstOrThrow({ where: { name: 'Prairie Finance (sample)' } })
    ).id;
  });
  afterAll(async () => {
    await t.close();
    process.env.DATABASE_URL = sharedDatabase;
    if (computerZone === undefined) delete process.env.TZ;
    else process.env.TZ = computerZone;
  });

  it('the test really runs in another time zone', async () => {
    expect(new Date(LATE).getTimezoneOffset()).toBe(offset);
    const [row] = await t.prisma.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') tz`;
    expect(row!.tz).toBe(zone);
    expect(shopDate(t.clock.now())).toBe(TODAY);
  });

  it('a sale: due today, on the invoice, in today’s report and dashboards, not tomorrow’s', async () => {
    const before = await get(`/api/reports/sales?from=${TODAY}&to=${TODAY}`);
    const s = await sell();
    const row = await t.prisma.invoice.findUniqueOrThrow({ where: { id: s.id } });
    expect(row.issuedAt.toISOString()).toBe('2026-12-14T05:30:00.000Z');
    expect(columnDay(row.paymentDueDate)).toBe(TODAY);
    expect((await get(`/api/invoices/${s.id}`)).body).toMatchObject({ paymentDueDate: TODAY });
    const doc = await t.app.get(DocumentsService).html('invoice', s.id);
    expect(doc.html).toContain('December 13, 2026');
    expect(doc.html).not.toContain('Payment Due'); // due on receipt: not printed
    expect(doc.html).not.toContain('December 14, 2026');

    const added = Number(before.body.totals.sales) + 45.99;
    const today = await get(`/api/reports/sales?from=${TODAY}&to=${TODAY}`);
    expect(Number(today.body.totals.sales)).toBeCloseTo(added, 2);
    const tomorrow = await get(`/api/reports/sales?from=${TOMORROW}&to=${TOMORROW}`);
    expect(tomorrow.body.totals).toMatchObject({ sales: '0.00', invoices: 0 });
    const dash = await get('/api/dashboard');
    expect(dash.body).toMatchObject({ today: TODAY, salesToday: added.toFixed(2) });
    expect((await get('/api/dashboard/owner')).body).toMatchObject({
      today: TODAY,
      salesToday: added.toFixed(2),
    });
    const gst = await get(`/api/reports/gst?from=${TOMORROW}&to=${TOMORROW}`);
    expect(gst.body.lines.invoices.count).toBe(0);
  });

  it('finance money can be marked received today; not yesterday, not tomorrow', async () => {
    const s = await sell();
    const paid = await post(`/api/invoices/${s.id}/payments`, {
      method: 'FINANCE',
      amount: s.total,
      financeCompanyId: ids.prairie,
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const p = await t.prisma.payment.findFirstOrThrow({
      where: { allocations: { some: { invoiceId: s.id } } },
    });
    const received = (receivedOn: string) => post(`/api/finance/${p.id}/received`, { receivedOn });
    expect((await received(TOMORROW)).body.code).toBe('BAD_DATE');
    expect((await received(YESTERDAY)).body.code).toBe('BAD_DATE');
    const ok = await received(TODAY);
    expect(ok.body).toEqual({ ok: true });
    const list = await get('/api/finance/to-collect?show=RECEIVED');
    expect(JSON.stringify(list.body)).toContain(`"receivedOn":"${TODAY}"`);
  });

  it('an estimate: valid 30 days from today; today is allowed, yesterday is not', async () => {
    const made = await post('/api/quotations', {
      kind: 'ESTIMATE',
      customerId: ids.sarah,
      lines: [
        { kind: 'ITEM', skuId: ids.cushion, quantity: 1, discount: null, fulfilment: 'PICKUP' },
      ],
      billDiscount: null,
      deliveryCharge: '0',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const url = `/api/quotations/${made.body.id as string}`;
    expect((await get(url)).body.validUntil).toBe('2027-01-12');
    const until = (validUntil: string) =>
      owner.patch(`${url}/valid-until`).set(APP_HEADER).send({ validUntil });
    expect((await until(YESTERDAY)).body.code).toBe('BAD_DATE');
    expect((await until(TODAY)).status).toBe(200);
    expect((await get(url)).body.status).toBe('DRAFT'); // not expired on its last evening
  });

  it('deliveries: the list opens on today; return days count from the shop’s day', async () => {
    const s = await sell();
    await post(`/api/invoices/${s.id}/payments`, { method: 'CARD', amount: s.total });
    const c = await t.prisma.invoiceLineComponent.findFirstOrThrow({
      where: { line: { invoiceId: s.id } },
    });
    const items = [{ componentId: c.id, quantity: 1 }];
    const d = await post(`/api/invoices/${s.id}/deliveries`, {
      type: 'PICKUP',
      date: TODAY,
      items,
    });
    expect(d.status).toBe(201);
    const list = (await get('/api/deliveries')).body as { id: string; date: string }[];
    expect(list.find((x) => x.id === d.body.id)).toMatchObject({ date: TODAY });
    const done = await post(`/api/deliveries/${d.body.id as string}/done`, {
      items,
      receivedByName: 'Sarah Thompson',
      fromLocationId: ids.showroom,
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const r = await get(`/api/invoices/${s.id}/returnable`);
    expect(r.body.pieces[0]).toMatchObject({ deliveredOn: TODAY });
  });

  it('expenses: the form starts on today; tomorrow is refused', async () => {
    const form = await get('/api/expenses/form');
    expect(form.body.today).toBe(TODAY);
    const categoryId = (form.body.categories as { id: string }[])[0]!.id;
    const add = (date: string) =>
      post('/api/expenses', {
        categoryId,
        date,
        amountTotal: '10.50',
        gstAmount: '0.50',
        paidWith: 'CARD',
        note: 'Tape',
      });
    expect((await add(TOMORROW)).body.code).toBe('EXPENSE_DATE');
    const ok = await add(TODAY);
    expect(ok.status).toBe(201);
    const row = await t.prisma.expense.findUniqueOrThrow({ where: { id: ok.body.id as string } });
    expect(row.date).toEqual(dayColumn(TODAY));
    const list = await get(`/api/expenses?from=${TODAY}&to=${TODAY}`);
    expect((list.body.rows as { date: string }[]).map((e) => e.date)).toContain(TODAY);
  });

  it('tasks: due today is "due today"; due yesterday is overdue', async () => {
    for (const [title, dueDate] of [
      ['Today', TODAY],
      ['Yesterday', YESTERDAY],
    ])
      expect((await post('/api/tasks', { title, dueDate, assigneeId: ids.owner })).status).toBe(
        201,
      );
    const rows = (await get('/api/tasks?view=mine')).body.rows as { title: string }[];
    const task = (title: string) => rows.find((r) => r.title === title);
    expect(task('Today')).toMatchObject({ dueDate: TODAY, dueToday: true, overdue: false });
    expect(task('Yesterday')).toMatchObject({ dueDate: YESTERDAY, overdue: true });
  });

  it('a new GST rate from tomorrow is not used tonight', async () => {
    const add = (effectiveFrom: string) =>
      post('/api/settings/tax-rates', { ratePct: '6', effectiveFrom });
    expect((await add(YESTERDAY)).body.code).toBe('RATE_IN_THE_PAST');
    expect((await add(TOMORROW)).status).toBe(201);
    const rates = (await get('/api/settings/tax-rates')).body as object[];
    expect(rates[0]).toMatchObject({ effectiveFrom: TOMORROW });
    expect(rates[1]).toMatchObject({ effectiveTo: TODAY });
    expect((await sell()).total).toBe('48.29'); // 45.99 + 5%
  });

  it('a purchase order: ordered today, GST of today on the paper', async () => {
    const supplier = await t.prisma.supplier.findFirstOrThrow();
    const po = await post('/api/purchasing/orders', {
      supplierId: supplier.id,
      lines: [{ skuId: ids.cushion, quantity: 2, unitCost: '10' }],
    });
    expect(po.status, JSON.stringify(po.body)).toBe(201);
    const id = po.body.id as string;
    expect((await post(`/api/purchasing/orders/${id}/status`, { action: 'send' })).status).toBe(
      201,
    );
    expect((await get(`/api/purchasing/orders/${id}`)).body.orderedAt).toBe(TODAY);
    const doc = await t.app.get(DocumentsService).html('purchase-order', id);
    expect(doc.html).toContain(TODAY);
    expect(doc.html).toContain('$21.00'); // 20.00 + 5%, not tomorrow's 6%
  });

  it('lists in Excel show the shop’s time, not UTC', async () => {
    const restock = await sheetText(post('/api/inventory/restock.xlsx', {}));
    const stock = await sheetText(get('/api/reports/stock.xlsx'));
    const stockReport = await sheetText(get('/api/reports/stock/export?format=xlsx'));
    for (const text of [restock, stock, stockReport]) {
      expect(text).toContain('2026-12-13 23:30');
      expect(text).not.toContain('UTC');
    }
  });

  it('sample sales: dates follow the shop’s day too', async () => {
    await seedDemoSales(t.prisma);
    const samples = await t.prisma.invoice.findMany({
      where: { notes: { startsWith: 'Sample sale' } },
      include: { deliveries: true },
    });
    expect(samples.length).toBeGreaterThan(0);
    for (const i of samples)
      for (const d of i.deliveries) expect(columnDay(d.scheduledDate)).toBe(shopDate(d.doneAt!));
  });

  it('half an hour later it is tomorrow everywhere', async () => {
    t.clock.set('2026-12-14T06:01:00Z'); // 12:01 am
    owner = t.browser();
    await signIn(owner, 'owner', 'owner123');
    expect((await get('/api/dashboard')).body).toMatchObject({
      today: TOMORROW,
      salesToday: '0.00',
    });
    expect((await get('/api/expenses/form')).body.today).toBe(TOMORROW);
    expect((await sell()).total).toBe('48.75'); // 45.99 + 6%: the new rate has started
  });
});
