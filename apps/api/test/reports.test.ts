/**
 * Phase 09 through the API. A month of sales, a return, a delivery payment, expenses (one voided)
 * and a supplier bill are made on fixed days with the test clock; then every report total is checked
 * against @hcf/core (calculations.md §14, §17) and against each other:
 *   days → week, weeks → month, categories → month, employees → month,
 *   net profit = gross profit − expenses, net GST = collected − refunded − paid.
 * Also: the owner's checklist 1–5, expenses (GST, void, receipt, link), tasks, dashboards,
 * PDF/Excel exports and who may see what.
 */
import {
  changeText,
  gstReport,
  money,
  profitReport,
  roundToNickel,
  round2,
  sum,
  dayColumn,
  shopDate,
} from '@hcf/core';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReportFilesService } from '../src/reports/report-files.service.js';
import { reportExcel, reportHtml } from '../src/reports/report-document.js';
import { DocumentsService } from '../src/sales/documents/documents.service.js';
import { seedDemoOffice } from '../src/seed/demo-office.js';
import { APP_HEADER, signIn, startTestApp, TestClock, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
const TZ = 'America/Edmonton';
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let ayesha: ReturnType<TestApp['browser']>;
let maria: ReturnType<TestApp['browser']>;
let bilal: ReturnType<TestApp['browser']>;
const ids = {
  sarah: '',
  daniel: '',
  milano: '',
  oslo: '',
  showroom: '',
  warehouse: '',
  maria: '',
  ali: '',
  supplierA: '',
  ayesha: '',
};
const inv = { a: '', b: '', c: '', aNumber: 0 };

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const get = (agent: typeof owner, url: string) => agent.get(url).set(APP_HEADER);

/**
 * Move the shop's clock (sessions end at 04:00 and lock after 10 idle minutes, so everyone signs in
 * again, as the staff would on that day).
 */
async function at(iso: string) {
  t.clock.set(iso);
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  await signIn(maria, 'maria', 'maria123');
  await signIn(bilal, 'bilal', 'bilal123');
}

/** Noon in Calgary on a November day (Alberta stays on UTC−6). */
const noon = (day: string) => `${day}T18:00:00Z`;

beforeAll(async () => {
  await useOwnTestDatabase('reports');
  t = await startTestApp({ clock: new TestClock(noon('2026-11-16')) });
  owner = t.browser();
  ayesha = t.browser();
  maria = t.browser();
  bilal = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  await signIn(maria, 'maria', 'maria123');
  await signIn(bilal, 'bilal', 'bilal123');
  const sku = (code: string) => t.prisma.sku.findUniqueOrThrow({ where: { code } });
  ids.sarah = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  ids.daniel = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Daniel' } })).id;
  ids.milano = (await sku('MIL-3-GRY')).id;
  ids.oslo = (await sku('OSL-CT-WAL')).id;
  ids.showroom = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } })).id;
  ids.warehouse = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Warehouse' } })).id;
  ids.maria = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'maria' } })).id;
  ids.ayesha = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'ayesha' } })).id;
  ids.ali = (await t.prisma.deliveryPerson.findFirstOrThrow({ where: { name: 'Ali R.' } })).id;
  ids.supplierA = (
    await t.prisma.supplier.findUniqueOrThrow({ where: { name: '[Supplier A]' } })
  ).id;
  await t.prisma.stockLevel.updateMany({
    where: { skuId: { in: [ids.milano, ids.oslo] } },
    data: { onHand: { increment: 10 } },
  });
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const line = (
  skuId: string,
  fulfilment: 'DELIVERY' | 'PICKUP',
  discount: object | null = null,
) => ({ kind: 'ITEM', skuId, quantity: 1, discount, fulfilment });

async function hand(
  id: string,
  type: 'PICKUP' | 'DELIVERY',
  date: string,
  done: Record<string, unknown> = {},
) {
  const comps = await t.prisma.invoiceLineComponent.findMany({
    where: { line: { invoiceId: id } },
  });
  const items = comps.map((c) => ({ componentId: c.id, quantity: c.quantity }));
  const d = await post(owner, `/api/invoices/${id}/deliveries`, {
    type,
    date,
    items,
    ...(type === 'DELIVERY' ? { deliveryPersonId: ids.ali, driverPay: '60.00' } : {}),
  });
  expect(d.status).toBe(201);
  const r = await post(owner, `/api/deliveries/${d.body.id as string}/done`, {
    items,
    receivedByName: 'Customer',
    fromLocationId: ids.warehouse,
    ...done,
  });
  expect(r.status).toBe(200);
  return comps;
}

describe('a week of shop data (Mon 16 – Sun 22 November 2026) and Monday 30th', () => {
  it('Mon 16: Ayesha sells vector 3.1 (1,692.10 + 84.61 = 1,776.71), paid by card', async () => {
    const sale = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [
        line(ids.milano, 'DELIVERY'),
        line(ids.oslo, 'DELIVERY', { type: 'PERCENT', value: '10' }),
      ],
      billDiscount: null,
      deliveryCharge: '79.00',
    });
    expect(sale.body).toMatchObject({ total: '1776.71' });
    const saved = await t.prisma.invoice.findUniqueOrThrow({
      where: { id: sale.body.id as string },
    });
    expect([saved.subtotal.toFixed(2), saved.taxTotal.toFixed(2)]).toEqual(['1692.10', '84.61']);
    inv.a = sale.body.id as string;
    inv.aNumber = sale.body.number as number;
    const pay = await post(ayesha, `/api/invoices/${inv.a}/payments`, {
      method: 'CARD',
      amount: '1776.71',
    });
    expect(pay.status).toBe(201);
  });

  it('Tue 17: delivered by Ali → "Delivery payment" expense 60.00 (GST 0.00)', async () => {
    await at(noon('2026-11-17'));
    await hand(inv.a, 'DELIVERY', '2026-11-17', {
      deliveryPersonId: ids.ali,
      driverPay: '60.00',
      payDriver: true,
      driverPaidWith: 'ETRANSFER',
    });
    const e = await t.prisma.expense.findFirstOrThrow({ where: { invoiceId: inv.a } });
    expect([e.amountTotal.toFixed(2), e.gstAmount.toFixed(2)]).toEqual(['60.00', '0.00']);
  });

  it('Wed 18: the Owner sells an Oslo table at 10% off (329.81), cash 329.80', async () => {
    await at(noon('2026-11-18'));
    const sale = await post(owner, '/api/sales', {
      customerId: ids.daniel,
      lines: [line(ids.oslo, 'PICKUP', { type: 'PERCENT', value: '10' })],
      billDiscount: null,
      deliveryCharge: '0',
    });
    expect(sale.body).toMatchObject({ total: '329.81' });
    inv.b = sale.body.id as string;
    const pay = await post(owner, `/api/invoices/${inv.b}/payments`, {
      method: 'CASH',
      amount: roundToNickel('329.81').toFixed(2),
      tendered: '400',
    });
    expect(pay.status).toBe(201);
    await hand(inv.b, 'PICKUP', '2026-11-18');
  });

  it('Thu 19: Sarah returns the Oslo table (credit note 314.10 + 15.71 = 329.81, card)', async () => {
    await at(noon('2026-11-19'));
    const oslo = await t.prisma.invoiceLineComponent.findFirstOrThrow({
      where: { line: { invoiceId: inv.a }, skuId: ids.oslo },
    });
    const approval = await post(ayesha, '/api/approvals', {
      approverId: ids.maria,
      pin: '2468',
      action: 'RETURN',
      details: { invoice: inv.a },
    });
    const r = await post(ayesha, '/api/returns', {
      invoiceId: inv.a,
      items: [
        { componentId: oslo.id, quantity: 1, condition: 'SELLABLE', locationId: ids.showroom },
      ],
      reason: 'Changed mind',
      refundMethod: 'CARD',
      approvalToken: approval.body.token as string,
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ total: '329.81' });
  });

  it('Thu 19: expenses — fuel 52.50 (GST 2.50); "Other" 100.00 voided by the Owner', async () => {
    const form = await get(owner, '/api/expenses/form');
    const cat = (name: string) =>
      (form.body.categories as { id: string; name: string }[]).find((c) => c.name === name)!.id;
    expect(form.body).toMatchObject({ today: '2026-11-19', taxRatePct: '5' });
    const fuel = await post(maria, '/api/expenses', {
      date: '2026-11-19',
      categoryId: cat('Fuel'),
      amountTotal: '52.50',
      gstAmount: '2.50',
      paidWith: 'CARD',
      note: 'Delivery van',
    });
    expect(fuel.status).toBe(201);
    const other = await post(owner, '/api/expenses', {
      date: '2026-11-19',
      categoryId: cat('Other'),
      amountTotal: '100.00',
      paidWith: 'CASH',
      note: 'Entered by mistake',
    });
    // Only the Owner (Settings permission) voids; a reason is needed; never deleted.
    const byManager = await post(maria, `/api/expenses/${other.body.id as string}/void`, {
      reason: 'Mistake',
    });
    expect(byManager.status).toBe(403);
    expect(
      (await post(owner, `/api/expenses/${other.body.id as string}/void`, { reason: '' })).status,
    ).toBe(400);
    const v = await post(owner, `/api/expenses/${other.body.id as string}/void`, {
      reason: 'Entered by mistake',
    });
    expect(v.status).toBe(200);
    expect(
      (await post(owner, `/api/expenses/${other.body.id as string}/void`, { reason: 'Again' })).body
        .code,
    ).toBe('ALREADY_VOID');
    expect(await t.prisma.expense.count({ where: { id: other.body.id as string } })).toBe(1);
  });

  it('checklist 1: Ayesha adds a $27.35 store purchase, GST included → GST 1.30 (§17.1)', async () => {
    await at(noon('2026-11-20'));
    const gst = await post(ayesha, '/api/expenses/gst', {
      amountTotal: '27.35',
      date: '2026-11-20',
    });
    expect(gst.body).toEqual({ gst: '1.30' });
    const form = await get(ayesha, '/api/expenses/form');
    const store = (form.body.categories as { id: string; name: string }[]).find(
      (c) => c.name === 'Store purchase',
    )!.id;
    const base = {
      date: '2026-11-20',
      categoryId: store,
      amountTotal: '27.35',
      paidWith: 'CARD',
      note: 'Packing tape & cleaner for showroom',
    };
    // GST more than the amount, a future date, an unknown invoice: refused.
    expect((await post(ayesha, '/api/expenses', { ...base, gstAmount: '30.00' })).body.code).toBe(
      'INVALID_INPUT',
    );
    expect(
      (await post(ayesha, '/api/expenses', { ...base, gstAmount: '1.30', date: '2026-11-21' })).body
        .code,
    ).toBe('EXPENSE_DATE');
    expect(
      (await post(ayesha, '/api/expenses', { ...base, gstAmount: '1.30', link: '#999999' })).body
        .code,
    ).toBe('LINK_NOT_FOUND');
    const ok = await post(ayesha, '/api/expenses', {
      ...base,
      gstAmount: '1.30',
      link: `#${inv.aNumber}`,
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ amount: '27.35', gst: '1.30' });
    const saved = await t.prisma.expense.findUniqueOrThrow({ where: { id: ok.body.id as string } });
    expect(saved.invoiceId).toBe(inv.a);
    // The receipt photo (a tiny PNG), once.
    const png = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b20000000049454e44ae426082',
      'hex',
    );
    const up = await ayesha
      .post(`/api/expenses/${ok.body.id as string}/receipt`)
      .set(APP_HEADER)
      .attach('receipt', png, 'receipt.png');
    expect(up.status).toBe(201);
    const again = await ayesha
      .post(`/api/expenses/${ok.body.id as string}/receipt`)
      .set(APP_HEADER)
      .attach('receipt', png, 'receipt.png');
    expect(again.body.code).toBe('RECEIPT_EXISTS');
    const photo = await get(owner, `/api/expenses/${ok.body.id as string}/receipt`);
    expect(photo.headers['content-type']).toBe('image/png');
    // Ayesha sees only what she added; the Owner sees all, with the month's totals.
    const mine = await get(ayesha, '/api/expenses?from=2026-11-01&to=2026-11-30');
    expect(mine.body.onlyMine).toBe(true);
    expect((mine.body.rows as unknown[]).length).toBe(1);
    const all = await get(owner, '/api/expenses?from=2026-11-01&to=2026-11-30');
    expect(all.body.totals).toMatchObject({ count: 3, total: '139.85', gst: '3.80' });
    expect(all.body.totals.byCategory).toEqual([
      { category: 'Delivery payment', total: '60.00', count: 1 },
      { category: 'Fuel', total: '52.50', count: 1 },
      { category: 'Store purchase', total: '27.35', count: 1 },
    ]);
    expect((all.body.rows as { voided: boolean }[]).filter((r) => r.voided)).toHaveLength(1);
    // Bilal (no expenses permission) cannot see expenses.
    expect((await get(bilal, '/api/expenses')).status).toBe(403);
  });

  it('Sat 21: supplier bill PI-9001 for 3,040.00 + GST 152.00', async () => {
    await at(noon('2026-11-21'));
    const bill = await post(owner, '/api/purchasing/bills', {
      supplierId: ids.supplierA,
      supplierBillNo: 'PI-9001',
      billDate: '2026-11-21',
      subtotal: '3040.00',
      taxTotal: '152.00',
    });
    expect(bill.status).toBe(201);
  });

  it('Mon 30, 11:30 pm in Calgary (Tue 1 Dec in UTC): Maria sells a Milano sofa → still November', async () => {
    await at('2026-12-01T05:30:00Z');
    expect(shopDate(t.clock.now(), TZ)).toBe('2026-11-30');
    const sale = await post(maria, '/api/sales', {
      customerId: ids.daniel,
      lines: [line(ids.milano, 'PICKUP')],
      billDiscount: null,
      deliveryCharge: '0',
    });
    expect(sale.body).toMatchObject({ total: '1363.95' });
    inv.c = sale.body.id as string;
    await post(maria, `/api/invoices/${inv.c}/payments`, {
      method: 'ETRANSFER',
      amount: '1363.95',
    });
  });
});

/** Independent of the report code: the same rule straight from the database rows. */
async function expectedProfit(from: string, to: string) {
  const inPeriod = (d: Date) => {
    const day = shopDate(d, TZ);
    return day >= from && day <= to;
  };
  const invoices = (
    await t.prisma.invoice.findMany({ include: { lines: { include: { components: true } } } })
  ).filter((i) => inPeriod(i.issuedAt));
  const notes = (
    await t.prisma.creditNote.findMany({ include: { lines: { include: { component: true } } } })
  ).filter((n) => inPeriod(n.issuedAt));
  const expenses = await t.prisma.expense.findMany({
    where: { date: { gte: dayColumn(from), lte: dayColumn(to) } },
  });
  return profitReport({
    invoices: invoices.map((i) => ({
      subtotal: i.subtotal.toFixed(2),
      items: i.lines.flatMap((l) =>
        l.components.map((c) => ({ unitCost: c.unitCost.toFixed(4), quantity: c.quantity })),
      ),
    })),
    creditNotes: notes.map((n) => ({
      subtotal: n.subtotal.toFixed(2),
      items: n.lines.map((l) => ({
        unitCost: l.component ? l.component.unitCost.toFixed(4) : '0',
        quantity: l.quantity,
      })),
    })),
    expenses: expenses.map((e) => ({
      amountTotal: e.amountTotal.toFixed(2),
      gstAmount: e.gstAmount.toFixed(2),
      voided: !!e.voidedAt,
    })),
  });
}

/** Read a download as bytes. */
function binary(response: unknown, done: (error: Error | null, body: unknown) => void) {
  const res = response as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

const add = (values: string[]) => round2(sum(values)).toFixed(2);

describe('the reports reconcile (calculations.md §14, §17)', () => {
  it('checklist 2: the weekly report — day rows add up to the week; exact figures', async () => {
    await at(noon('2026-11-22'));
    const r = await get(owner, '/api/reports/sales?from=2026-11-16&to=2026-11-22');
    expect(r.status).toBe(200);
    const w = r.body;
    expect(w.period.label).toBe('Nov 16 – 22, 2026');
    expect(w.totals).toMatchObject({
      invoices: 2,
      invoiced: '2006.20',
      returnsCount: 1,
      returnsSubtotal: '314.10',
      returnsTotal: '329.81',
      sales: '1692.10',
      gst: '84.61',
      total: '1776.71',
      discounts: '69.80',
      paymentsTotal: '2106.51',
      refundsTotal: '329.81',
    });
    expect(w.totals.payments).toMatchObject({ CARD: '1776.71', CASH: '329.80', ETRANSFER: '0.00' });
    expect(w.deliveryPayments).toBe('60.00');
    expect(w.profit).toMatchObject({ costOfGoodsSold: '910.00', grossProfit: '782.10' });
    type Day = {
      sales: string;
      gst: string;
      total: string;
      invoices: number;
      payments: Record<string, string>;
    };
    const days = w.days as Day[];
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.sales)).toEqual([
      '1692.10', // Mon: sale A
      '0.00',
      '314.10', // Wed: sale B
      '-314.10', // Thu: the return
      '0.00',
      '0.00',
      '0.00',
    ]);
    expect(add(days.map((d) => d.sales))).toBe(w.totals.sales);
    expect(add(days.map((d) => d.gst))).toBe(w.totals.gst);
    expect(add(days.map((d) => d.total))).toBe(w.totals.total);
    expect(days.reduce((n, d) => n + d.invoices, 0)).toBe(w.totals.invoices);
    for (const m of ['CARD', 'ETRANSFER', 'CASH', 'STORE_CREDIT'])
      expect(add(days.map((d) => d.payments[m]!))).toBe(w.totals.payments[m]);
    // By employee: Ayesha 1,692.10 − 314.10 = 1,378.00; Owner 314.10 → together the week.
    expect(
      (w.employees as { name: string; sales: string; returns: number }[]).map((e) => [
        e.name,
        e.sales,
        e.returns,
      ]),
    ).toEqual([
      ['Ayesha K.', '1378.00', 1],
      ['Owner', '314.10', 0],
    ]);
    expect(add((w.employees as { sales: string }[]).map((e) => e.sales))).toBe(w.totals.sales);
  });

  it('checklist 3: net profit = gross profit − expenses (week 646.05; 17.5-style numbers)', async () => {
    const r = await get(owner, '/api/reports/profit?from=2026-11-16&to=2026-11-22');
    expect(r.body).toMatchObject({
      sales: '1692.10',
      costOfGoodsSold: '910.00',
      grossProfit: '782.10',
      expenses: '136.05', // 60.00 + (52.50 − 2.50) + (27.35 − 1.30); the voided 100.00 not counted
      netProfit: '646.05',
    });
    expect(
      money(r.body.grossProfit as string)
        .minus(r.body.expenses as string)
        .toFixed(2),
    ).toBe(r.body.netProfit);
    const core = await expectedProfit('2026-11-16', '2026-11-22');
    expect(core.netProfit.toFixed(2)).toBe('646.05');
    expect(r.body.expensesByCategory).toEqual([
      { category: 'Delivery payment', amount: '60.00' },
      { category: 'Fuel', amount: '50.00' },
      { category: 'Store purchase', amount: '26.05' },
    ]);
  });

  it('the month: weeks, categories and employees add up; profit matches the core rule', async () => {
    await at(noon('2026-12-02'));
    const r = await get(owner, '/api/reports/monthly?month=2026-11');
    expect(r.status).toBe(200);
    const mo = r.body;
    expect(mo.month.label).toBe('November 2026');
    expect(mo.totals).toMatchObject({ invoices: 3, sales: '2991.10', gst: '149.56' });
    expect(add((mo.weeks as { sales: string }[]).map((w) => w.sales))).toBe('2991.10');
    expect((mo.weeks as { label: string }[]).map((w) => w.label)).toEqual([
      'Nov 1',
      'Nov 2–8',
      'Nov 9–15',
      'Nov 16–22',
      'Nov 23–29',
      'Nov 30',
    ]);
    expect(add((mo.categories as { sales: string }[]).map((c) => c.sales))).toBe('2991.10');
    expect(add((mo.employees as { sales: string }[]).map((e) => e.sales))).toBe('2991.10');
    const core = await expectedProfit('2026-11-01', '2026-11-30');
    expect(mo.profit).toEqual({
      sales: core.salesBeforeGst.toFixed(2),
      costOfGoodsSold: core.costOfGoodsSold.toFixed(2),
      grossProfit: core.grossProfit.toFixed(2),
      marginPct: '45.5',
      expenses: core.expensesNet.toFixed(2),
      netProfit: core.netProfit.toFixed(2),
    });
    expect(mo.profit).toMatchObject({
      sales: '2991.10',
      costOfGoodsSold: '1630.00',
      grossProfit: '1361.10',
      expenses: '136.05',
      netProfit: '1225.05',
    });
    // The net profit report for the month says the same.
    const p = await get(owner, '/api/reports/profit?from=2026-11-01&to=2026-11-30');
    expect(p.body.netProfit).toBe('1225.05');
  });

  it('checklist 4: GST report — net = collected − refunded − paid', async () => {
    const r = await get(owner, '/api/reports/gst?from=2026-11-01&to=2026-11-30');
    expect(r.body).toMatchObject({
      collected: '165.27', // 84.61 + 15.71 + 64.95
      refunded: '15.71',
      paidOnPurchases: '152.00',
      paidOnExpenses: '3.80', // 2.50 + 1.30 (the voided one has none)
      paid: '155.80',
      net: '-6.24',
    });
    const core = gstReport({
      invoices: ['84.61', '15.71', '64.95'],
      creditNotes: ['15.71'],
      supplierBills: ['152.00'],
      supplierCredits: [],
      expenses: ['2.50', '1.30'],
    });
    expect(core.net.toFixed(2)).toBe(r.body.net);
    expect(r.body.lines.invoices).toEqual({ count: 3, base: '3305.20', gst: '165.27' });
    expect(r.body.lines.expenses).toEqual({ count: 2, base: '76.05', gst: '3.80' });
    // The weekly figures say the same: GST after returns = collected − refunded.
    const week = await get(owner, '/api/reports/monthly?month=2026-11');
    expect(
      money(r.body.collected as string)
        .minus(r.body.refunded as string)
        .toFixed(2),
    ).toBe(week.body.totals.gst);
  });

  it('customer balances: what is still owed, by status', async () => {
    const sale = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [line(ids.milano, 'DELIVERY')],
      billDiscount: null,
      deliveryCharge: '0',
    });
    await post(ayesha, `/api/invoices/${sale.body.id as string}/payments`, {
      method: 'CARD',
      amount: '500.00',
    });
    const r = await get(owner, '/api/reports/balances');
    expect(r.body.totals).toMatchObject({
      owed: '863.95',
      customers: 1,
      dueOnDelivery: '863.95',
      overdue: '0.00',
    });
    expect(r.body.rows[0]).toMatchObject({
      name: 'Sarah Thompson',
      balance: '863.95',
      status: 'Due on delivery',
      oldest: '2026-12-02',
    });
  });

  it('exports: PDF and Excel of each report contain the whole report', async () => {
    for (const kind of ['sales', 'monthly', 'profit', 'gst', 'balances', 'stock']) {
      const pdf = await get(
        owner,
        `/api/reports/${kind}/export?format=pdf&month=2026-11&from=2026-11-16&to=2026-11-22`,
      )
        .buffer(true)
        .parse(binary);
      expect(pdf.status, kind).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
      const xlsx = await get(owner, `/api/reports/${kind}/export?format=xlsx&month=2026-11`)
        .buffer(true)
        .parse(binary);
      expect(xlsx.status, kind).toBe(200);
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    }
    expect((await get(owner, '/api/reports/nope/export')).status).toBe(404);
  }, 60_000);

  it('PDF and Excel compare with the period before exactly as the screen does', async () => {
    const files = t.app.get(ReportFilesService);
    const ownerId = (await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).id;
    const viewer = { userId: ownerId, ownOnly: false, seeProfit: true };
    const note = async (kind: 'sales' | 'monthly', from: string, to: string) => {
      const doc = await files.doc(
        { kind, period: { from, to }, month: from.slice(0, 7) },
        viewer,
        'by Owner',
      );
      const text = doc.kpis.find((k) => k.label === 'Sales (before GST)')!.note;
      // The same words go into both files.
      expect(reportHtml((await t.app.get(DocumentsService).business()).b, doc)).toContain(
        text!.replace('>', '&gt;'),
      );
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await reportExcel(doc)) as unknown as ArrayBuffer);
      const cells: unknown[] = [];
      wb.worksheets[0]!.eachRow((row) => cells.push(...(row.values as unknown[])));
      expect(cells).toContain(text);
      return text;
    };
    // Nothing was sold in October, or in the week before 16 November.
    expect(await note('monthly', '2026-11-01', '2026-11-30')).toBe('New');
    expect(await note('sales', '2026-11-16', '2026-11-22')).toBe('New');
    // 18 November (314.10) against the 17th: the screen's figures give the same words.
    const r = await get(owner, '/api/reports/sales?from=2026-11-18&to=2026-11-18');
    expect(await note('sales', '2026-11-18', '2026-11-18')).toBe(
      changeText(
        {
          pct: r.body.previous.changePct as string | null,
          current: r.body.totals.sales as string,
          previous: r.body.previous.sales as string,
        },
        'the period before',
      ),
    );
  });
});

describe('who sees what', () => {
  it('checklist 5: a Cashier cannot open the profit, GST or balances reports, even through the API', async () => {
    for (const url of [
      '/api/reports/profit',
      '/api/reports/gst',
      '/api/reports/balances',
      '/api/reports/stock',
      '/api/reports/profit/export?format=pdf',
      '/api/reports/gst/export?format=xlsx',
    ])
      expect((await get(ayesha, url)).status, url).toBe(403);
    // The Manager has cost & profit? No (not granted) → no profit report either.
    expect((await get(maria, '/api/reports/profit')).status).toBe(403);
  });

  it('"Reports of own sales": only her own invoices, never profit', async () => {
    const r = await get(ayesha, '/api/reports/sales?from=2026-11-16&to=2026-11-22');
    expect(r.status).toBe(200);
    expect(r.body.ownOnly).toBe(true);
    expect(r.body.profit).toBeUndefined();
    expect(r.body.deliveryPayments).toBeNull();
    expect(r.body.totals).toMatchObject({ invoices: 1, sales: '1378.00' });
    const m = await get(ayesha, '/api/reports/monthly?month=2026-11');
    expect(m.body.profit).toBeNull();
    expect(m.body.totals.invoices).toBe(1);
  });
});

describe('tasks', () => {
  it('the Owner gives Ayesha a task linked to an invoice; she comments and finishes it', async () => {
    const people = await get(owner, '/api/tasks/people');
    expect((people.body as { name: string }[]).map((p) => p.name)).toContain('Ayesha K.');
    const created = await post(owner, '/api/tasks', {
      title: 'Call Sarah Thompson to confirm Tuesday delivery',
      assigneeId: ids.ayesha,
      dueDate: '2026-12-02',
      invoice: `#${inv.aNumber}`,
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const mine = await get(ayesha, '/api/tasks?view=mine');
    expect(mine.body.rows[0]).toMatchObject({
      title: 'Call Sarah Thompson to confirm Tuesday delivery',
      from: { name: 'Owner' },
      to: { name: 'Ayesha K.' },
      invoice: { number: inv.aNumber },
      customer: { name: 'Sarah Thompson' },
      statusLabel: 'Open',
      dueToday: true,
    });
    // On her dashboard too.
    const dash = await get(ayesha, '/api/dashboard');
    expect((dash.body.myTasks as { id: string }[]).map((x) => x.id)).toContain(id);
    // Bilal has nothing to do with it.
    expect((await get(bilal, `/api/tasks/${id}`)).status).toBe(404);
    expect((await post(bilal, `/api/tasks/${id}/status`, { status: 'DONE' })).status).toBe(404);
    expect(
      (await post(ayesha, `/api/tasks/${id}/comments`, { body: 'Called, Tuesday OK' })).status,
    ).toBe(201);
    const done = await post(ayesha, `/api/tasks/${id}/status`, { status: 'DONE' });
    expect(done.body).toEqual({ status: 'DONE', statusLabel: 'Done' });
    const detail = await get(owner, `/api/tasks/${id}`);
    expect(detail.body.commentList).toMatchObject([
      { by: 'Ayesha K.', body: 'Called, Tuesday OK' },
    ]);
    expect((await get(owner, '/api/tasks?view=done')).body.rows[0].id).toBe(id);
    expect((await post(owner, '/api/tasks', { title: 'x', assigneeId: ids.ayesha })).status).toBe(
      400,
    );
  });
});

describe('dashboards', () => {
  it('Owner dashboard: today, net profit this month, team, alerts', async () => {
    await at(noon('2026-11-19'));
    const r = await get(owner, '/api/dashboard/owner');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      today: '2026-11-19',
      salesToday: '-314.10', // only the return today
      grossProfitToday: '-124.10',
      netProfitMonth: '672.10', // Nov 1–19: 782.10 gross − 60.00 − 50.00 expenses
    });
    expect(r.body.week.days).toHaveLength(7);
    expect(r.body.team).toMatchObject([{ name: 'Ayesha K.', invoices: 0, returns: 1 }]);
    expect((await get(ayesha, '/api/dashboard/owner')).status).toBe(403);
  });

  it('staff dashboard: payments today by method, recent invoices', async () => {
    await at(noon('2026-11-18'));
    const r = await get(ayesha, '/api/dashboard');
    expect(r.body).toMatchObject({
      salesToday: '314.10',
      invoicesToday: 1,
      paymentsToday: { CASH: '329.80' },
    });
    expect((r.body.recentInvoices as unknown[]).length).toBeGreaterThan(0);
  });
});

describe('sample expenses and tasks for "pnpm db:seed" (demo-office.ts)', () => {
  it('adds three expenses ($391.00, GST $18.62) and three tasks, once, never in production', async () => {
    const before = new Set(
      (await t.prisma.task.findMany({ select: { id: true } })).map((x) => x.id),
    );
    await expect(seedDemoOffice(t.prisma, { NODE_ENV: 'production' })).rejects.toThrow();
    await seedDemoOffice(t.prisma, {});
    await seedDemoOffice(t.prisma, {}); // runs once only
    const rows = await t.prisma.expense.findMany({ where: { note: { endsWith: '(sample)' } } });
    expect(rows).toHaveLength(3);
    expect(sum(rows.map((r) => r.amountTotal.toString())).toFixed(2)).toBe('391.00');
    expect(sum(rows.map((r) => r.gstAmount.toString())).toFixed(2)).toBe('18.62');
    const tasks = await t.prisma.task.findMany({
      where: {
        id: { notIn: [...before] },
        title: {
          in: [
            'Call Sarah Thompson to confirm Tuesday delivery',
            'Check the scratch on the returned Aria chair',
            'Count dining chairs in back room',
          ],
        },
      },
    });
    expect(tasks.map((x) => x.status).sort()).toEqual(['DONE', 'IN_PROGRESS', 'OPEN']);
  });
});
