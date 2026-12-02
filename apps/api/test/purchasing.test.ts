/**
 * Phase 08 through the API: the owner's checklist (calculations §10 vector 10.3, §16 vectors
 * 16.1–16.3 and 16.7), partial receipts, closing and cancelling orders, the Re-stock list's
 * "On order", draft orders from the Re-stock list, special orders, PDFs, permissions and the
 * database rules for supplier money.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDemoPurchasing } from '../src/seed/demo-purchasing.js';
import { onOrderBySku } from '../src/inventory/restock.service.js';
import { DocumentsService } from '../src/sales/documents/documents.service.js';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let ayesha: ReturnType<TestApp['browser']>;
const ids = {
  supplierA: '',
  supplierC: '',
  charcoal: '',
  osloWalnut: '',
  luna: '',
  warehouse: '',
  showroom: '',
  sarah: '',
};

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const put = (agent: typeof owner, url: string, body: object) =>
  agent.put(url).set(APP_HEADER).send(body);
const get = (agent: typeof owner, url: string) => agent.get(url).set(APP_HEADER);

beforeAll(async () => {
  await useOwnTestDatabase('purchasing');
  t = await startTestApp();
  owner = t.browser();
  ayesha = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  const supplier = (name: string) => t.prisma.supplier.findUniqueOrThrow({ where: { name } });
  const sku = (code: string) => t.prisma.sku.findUniqueOrThrow({ where: { code } });
  ids.supplierA = (await supplier('[Supplier A]')).id;
  ids.supplierC = (await supplier('[Supplier C]')).id;
  ids.charcoal = (await sku('MIL-3-CHR')).id;
  ids.osloWalnut = (await sku('OSL-CT-WAL')).id;
  ids.luna = (await sku('LUN-RC-BRN')).id;
  ids.warehouse = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Warehouse' } })).id;
  ids.showroom = (await t.prisma.location.findUniqueOrThrow({ where: { name: 'Showroom' } })).id;
  ids.sarah = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const level = (skuId: string, locationId: string) =>
  t.prisma.stockLevel.findUniqueOrThrow({ where: { skuId_locationId: { skuId, locationId } } });

async function restockLine(code: string) {
  const r = await get(owner, '/api/inventory/restock');
  expect(r.status).toBe(200);
  const lines = (
    r.body.groups as { lines: { code: string; onOrder: number; suggested: number }[] }[]
  ).flatMap((g) => g.lines);
  return lines.find((l) => l.code === code);
}

describe("owner's checklist: Milano Charcoal from [Supplier A]", () => {
  let poId = '';
  let receiptId = '';
  let billId = '';

  it('1. a PO for 4 Milano Charcoal @ 760.00 → 3,040.00 + GST 152.00 = 3,192.00 (16.1)', async () => {
    const r = await post(owner, '/api/purchasing/orders', {
      supplierId: ids.supplierA,
      expectedAt: '2026-12-10',
      lines: [{ skuId: ids.charcoal, quantity: 4, unitCost: '760' }],
    });
    expect(r.status).toBe(201);
    expect(r.body.label).toBe('PO-31');
    poId = r.body.id as string;
    const d = await get(owner, `/api/purchasing/orders/${poId}`);
    expect(d.body).toMatchObject({
      status: 'DRAFT',
      editable: true,
      subtotal: '3040.00',
      gst: '152.00',
      total: '3192.00',
    });
    // The Re-stock list counts it as on order (the draft too, so it is not suggested twice).
    expect(await restockLine('MIL-3-CHR')).toMatchObject({ onOrder: 4, suggested: 0 });
    const sent = await post(owner, `/api/purchasing/orders/${poId}/status`, { action: 'send' });
    expect(sent.body).toMatchObject({ status: 'SENT', statusLabel: 'Sent' });
  });

  it('1. receive 3 good + 1 damaged into the Warehouse; 2. average cost 720 → 750.0000 (10.3)', async () => {
    const before = await level(ids.charcoal, ids.warehouse);
    expect(before).toMatchObject({ onHand: 1, damaged: 0 });
    const d = await get(owner, `/api/purchasing/orders/${poId}`);
    const lineId = (d.body.lines as { id: string }[])[0]!.id;
    const r = await post(owner, `/api/purchasing/orders/${poId}/receive`, {
      locationId: ids.warehouse,
      lines: [{ poLineId: lineId, good: 3, damaged: 1, unitCost: '760.00' }],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ label: 'GR-1', status: 'RECEIVED' });
    receiptId = r.body.id as string;
    expect(await level(ids.charcoal, ids.warehouse)).toMatchObject({ onHand: 4, damaged: 1 });
    const sku = await t.prisma.sku.findUniqueOrThrow({ where: { id: ids.charcoal } });
    expect(sku.avgCost.toFixed(4)).toBe('750.0000');
    const moves = await t.prisma.stockMovement.findMany({
      where: { sourceType: 'GOODS_RECEIPT', sourceId: receiptId },
      orderBy: { status: 'asc' },
    });
    expect(moves.map((m) => [m.status, m.qtyChange, m.unitCost.toFixed(2)])).toEqual([
      ['SELLABLE', 3, '760.00'],
      ['DAMAGED', 1, '760.00'],
    ]);
    const damaged = await t.prisma.damagedItem.findFirstOrThrow({
      where: { skuId: ids.charcoal, closedAt: null },
    });
    expect(damaged).toMatchObject({ quantity: 1, source: 'Goods receipt GR-1' });
    expect(await restockLine('MIL-3-CHR')).toBeUndefined(); // 4 available, no longer low
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'GOODS_RECEIVED' },
    });
    expect(log.details).toMatchObject({ averageCost: ['MIL-3-CHR: 720.0000 → 750.0000'] });
    // Nothing more can arrive on a received order.
    const again = await post(owner, `/api/purchasing/orders/${poId}/receive`, {
      locationId: ids.warehouse,
      lines: [{ poLineId: lineId, good: 1, damaged: 0, unitCost: '760.00' }],
    });
    expect(again.status).toBe(409);
  });

  it('3. enter the supplier bill (pre-filled from GR-1) and pay half → balance 1,596.00 (16.2)', async () => {
    const toBill = await get(owner, `/api/purchasing/suppliers/${ids.supplierA}/receipts-to-bill`);
    expect(toBill.body).toEqual([
      expect.objectContaining({
        label: 'GR-1',
        po: 'PO-31',
        subtotal: '3040.00',
        taxTotal: '152.00',
        total: '3192.00',
      }),
    ]);
    const bill = await post(owner, '/api/purchasing/bills', {
      supplierId: ids.supplierA,
      supplierBillNo: 'PI-2287',
      goodsReceiptId: receiptId,
      billDate: '2026-11-26',
      dueDate: '2026-12-26',
      subtotal: '3040.00',
      taxTotal: '152.00',
    });
    expect(bill.status).toBe(201);
    expect(bill.body).toMatchObject({ total: '3192.00', creditApplied: '0.00' });
    billId = bill.body.id as string;
    const dup = await post(owner, '/api/purchasing/bills', {
      supplierId: ids.supplierA,
      supplierBillNo: 'PI-2287',
      billDate: '2026-11-26',
      subtotal: '10.00',
      taxTotal: '0.50',
    });
    expect(dup.status).toBe(409);

    const tooMuch = await post(owner, '/api/purchasing/payments', {
      supplierId: ids.supplierA,
      paidAt: '2026-11-26',
      method: 'ETRANSFER',
      amount: '3192.01',
      billIds: [billId],
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.code).toBe('PAYMENT_EXCEEDS_OWED');

    const pay = await post(owner, '/api/purchasing/payments', {
      supplierId: ids.supplierA,
      paidAt: '2026-11-26',
      method: 'ETRANSFER',
      amount: '1596.00',
      reference: 'Ref 55',
      billIds: [billId],
    });
    expect(pay.status).toBe(201);
    const ledger = await get(owner, `/api/purchasing/suppliers/${ids.supplierA}/ledger`);
    expect(ledger.body.balance).toBe('1596.00');
    expect(ledger.body.bills[0]).toMatchObject({
      supplierBillNo: 'PI-2287',
      po: 'PO-31',
      paid: '1596.00',
      open: '1596.00',
      status: 'PARTIALLY_PAID',
    });
    const list = await get(owner, '/api/purchasing/suppliers');
    const a = (list.body.suppliers as { id: string; balance: string; unpaidBills: number }[]).find(
      (s) => s.id === ids.supplierA,
    );
    expect(a).toMatchObject({ balance: '1596.00', unpaidBills: 1 });
    expect(list.body.totals.paidThisMonth).toBe('1596.00');
  });

  it('4. return the damaged one → credit 760.00 + GST 38.00 = 798.00; stock and balance update (16.3)', async () => {
    const can = await get(owner, `/api/purchasing/suppliers/${ids.supplierA}/returnable`);
    // Luna (also [Supplier A]) has a damaged unit in the Showroom from the demo data.
    const row = (
      can.body as {
        code: string;
        condition: string;
        quantity: number;
        unitCost: string;
        locationId: string;
      }[]
    ).find((x) => x.code === 'MIL-3-CHR' && x.condition === 'DAMAGED');
    expect(row).toMatchObject({
      code: 'MIL-3-CHR',
      condition: 'DAMAGED',
      quantity: 1,
      unitCost: '760.00',
      locationId: ids.warehouse,
    });
    const r = await post(owner, '/api/purchasing/returns', {
      supplierId: ids.supplierA,
      billId,
      note: 'Torn arm on arrival',
      lines: [
        {
          skuId: ids.charcoal,
          locationId: ids.warehouse,
          condition: 'DAMAGED',
          quantity: 1,
          unitCost: '760.00',
        },
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      label: 'SR-1',
      subtotal: '760.00',
      taxTotal: '38.00',
      credit: '798.00',
      applied: [{ bill: 'PI-2287', amount: '798.00' }],
      left: '0.00',
    });
    expect(await level(ids.charcoal, ids.warehouse)).toMatchObject({ onHand: 4, damaged: 0 });
    const item = await t.prisma.damagedItem.findFirstOrThrow({ where: { skuId: ids.charcoal } });
    expect(item).toMatchObject({
      decision: 'RETURN_TO_SUPPLIER',
      closedAt: expect.any(Date) as Date,
    });
    // The average cost of what is left does not change.
    const sku = await t.prisma.sku.findUniqueOrThrow({ where: { id: ids.charcoal } });
    expect(sku.avgCost.toFixed(4)).toBe('750.0000');
    const ledger = await get(owner, `/api/purchasing/suppliers/${ids.supplierA}/ledger`);
    expect(ledger.body.balance).toBe('798.00');
    expect(ledger.body.bills[0]).toMatchObject({ credited: '798.00', open: '798.00' });
    expect(
      (
        ledger.body.entries as {
          document: string;
          bill: string | null;
          paid: string | null;
          balance: string;
        }[]
      ).map((e) => [e.bill, e.paid, e.balance]),
    ).toEqual([
      ['3192.00', null, '3192.00'],
      [null, '1596.00', '1596.00'],
      [null, '798.00', '798.00'],
    ]);
    const move = await t.prisma.stockMovement.findFirstOrThrow({
      where: { reason: 'SUPPLIER_RETURN' },
    });
    expect(move).toMatchObject({ qtyChange: -1, status: 'DAMAGED', sourceType: 'SUPPLIER_RETURN' });
    // Pay the rest: the bill is Paid and nothing is owed.
    const pay = await post(owner, '/api/purchasing/payments', {
      supplierId: ids.supplierA,
      paidAt: '2026-11-26',
      method: 'CHEQUE',
      amount: '798.00',
      billIds: [billId],
    });
    expect(pay.status).toBe(201);
    const after = await get(owner, `/api/purchasing/suppliers/${ids.supplierA}/ledger`);
    expect(after.body).toMatchObject({ balance: '0.00', openBills: [] });
    expect(after.body.bills[0].status).toBe('PAID');
  });
});

describe('orders: partial receipts, close, cancel, change', () => {
  it('receives part, refuses too many, refuses changes once goods arrived, then closes', async () => {
    const po = await post(owner, '/api/purchasing/orders', {
      supplierId: ids.supplierC,
      lines: [{ skuId: ids.osloWalnut, quantity: 6, unitCost: '190.00' }],
    });
    const id = po.body.id as string;
    const changed = await put(owner, `/api/purchasing/orders/${id}`, {
      supplierId: ids.supplierC,
      lines: [{ skuId: ids.osloWalnut, quantity: 5, unitCost: '185.00' }],
    });
    expect(changed.status).toBe(200);
    const d = await get(owner, `/api/purchasing/orders/${id}`);
    expect(d.body).toMatchObject({ subtotal: '925.00', total: '971.25' });
    const lineId = (d.body.lines as { id: string }[])[0]!.id;
    const part = await post(owner, `/api/purchasing/orders/${id}/receive`, {
      locationId: ids.showroom,
      lines: [{ poLineId: lineId, good: 2, damaged: 0, unitCost: '185.00' }],
    });
    expect(part.body).toMatchObject({
      status: 'PARTIALLY_RECEIVED',
      statusLabel: 'Partly received',
    });
    expect((await onOrderBySku(t.prisma)).get(ids.osloWalnut)).toBe(3);
    const tooMany = await post(owner, `/api/purchasing/orders/${id}/receive`, {
      locationId: ids.showroom,
      lines: [{ poLineId: lineId, good: 3, damaged: 1, unitCost: '185.00' }],
    });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.code).toBe('RECEIPT_EXCEEDS_ORDER');
    const locked = await put(owner, `/api/purchasing/orders/${id}`, {
      supplierId: ids.supplierC,
      lines: [{ skuId: ids.osloWalnut, quantity: 9, unitCost: '185.00' }],
    });
    expect(locked.status).toBe(409);
    const cancel = await post(owner, `/api/purchasing/orders/${id}/status`, { action: 'cancel' });
    expect(cancel.status).toBe(409);
    const close = await post(owner, `/api/purchasing/orders/${id}/status`, { action: 'close' });
    expect(close.body.status).toBe('CLOSED');
    expect((await onOrderBySku(t.prisma)).get(ids.osloWalnut)).toBeUndefined();
  });

  it('cancels a draft; refuses the same item twice', async () => {
    const twice = await post(owner, '/api/purchasing/orders', {
      supplierId: ids.supplierC,
      lines: [
        { skuId: ids.osloWalnut, quantity: 1, unitCost: '190' },
        { skuId: ids.osloWalnut, quantity: 1, unitCost: '190' },
      ],
    });
    expect(twice.status).toBe(409);
    const po = await post(owner, '/api/purchasing/orders', {
      supplierId: ids.supplierC,
      lines: [{ skuId: ids.osloWalnut, quantity: 1, unitCost: '190' }],
    });
    const r = await post(owner, `/api/purchasing/orders/${po.body.id as string}/status`, {
      action: 'cancel',
    });
    expect(r.body.status).toBe('CANCELLED');
  });

  it('makes one draft order per supplier from the Re-stock list', async () => {
    const r = await post(owner, '/api/purchasing/orders/from-restock', { quantities: {} });
    expect(r.status).toBe(201);
    const created = r.body.created as { label: string; supplier: string; lines: number }[];
    expect(created.length).toBeGreaterThan(0);
    expect(new Set(created.map((c) => c.supplier)).size).toBe(created.length);
    // Now everything suggested is on order: the list suggests nothing more.
    const list = await get(owner, '/api/inventory/restock');
    const lines = (
      list.body.groups as { supplier: string | null; lines: { suggested: number }[] }[]
    )
      .filter((g) => g.supplier)
      .flatMap((g) => g.lines);
    expect(lines.every((l) => l.suggested === 0)).toBe(true);
    const again = await post(owner, '/api/purchasing/orders/from-restock', { quantities: {} });
    expect(again.status).toBe(409);
  });

  it('links a special-order line to a customer invoice piece; prints and emails the PO', async () => {
    const sale = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [
        { kind: 'ITEM', skuId: ids.luna, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
      ],
      billDiscount: null,
      deliveryCharge: '0',
    });
    expect(sale.status).toBe(201);
    const choices = await get(owner, `/api/purchasing/special-orders?skuId=${ids.luna}`);
    const choice = (
      choices.body as { componentId: string; invoiceNumber: number; customer: string }[]
    )[0]!;
    expect(choice).toMatchObject({
      customer: 'Sarah Thompson',
      invoiceNumber: sale.body.number as number,
    });
    const wrong = await post(owner, '/api/purchasing/orders', {
      supplierId: ids.supplierA,
      lines: [
        { skuId: ids.charcoal, quantity: 1, unitCost: '760', forComponentId: choice.componentId },
      ],
    });
    expect(wrong.status).toBe(409);
    const po = await post(owner, '/api/purchasing/orders', {
      supplierId: ids.supplierA,
      lines: [
        { skuId: ids.luna, quantity: 1, unitCost: '510', forComponentId: choice.componentId },
      ],
    });
    const d = await get(owner, `/api/purchasing/orders/${po.body.id as string}`);
    expect(d.body.lines[0].specialOrder).toMatchObject({
      invoiceNumber: sale.body.number as number,
      customer: 'Sarah Thompson',
    });
    const pdf = await get(owner, `/api/purchasing/orders/${po.body.id as string}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    const html = await t.app.get(DocumentsService).html('purchase-order', po.body.id as string);
    expect(html.html).toContain(`Special order (our ref. #${sale.body.number as number})`);
    expect(html.html).not.toContain('Sarah');
    const mail = await post(owner, `/api/purchasing/orders/${po.body.id as string}/email`, {
      to: 'orders@supplier.example',
    });
    expect(mail.body.status).toBe('QUEUED');
  });
});

describe('supplier credit left over goes on the next bill (16.6, 16.7)', () => {
  it('keeps the credit, shows the supplier owes us, and uses it on the next bill', async () => {
    const supplierC = ids.supplierC;
    const r = await post(owner, '/api/purchasing/returns', {
      supplierId: supplierC,
      lines: [
        {
          skuId: ids.osloWalnut,
          locationId: ids.showroom,
          condition: 'SELLABLE',
          quantity: 1,
          unitCost: '185.00',
        },
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ credit: '194.25', applied: [], left: '194.25' });
    let ledger = await get(owner, `/api/purchasing/suppliers/${supplierC}/ledger`);
    expect(ledger.body).toMatchObject({ balance: '-194.25', unusedCredit: '194.25' });
    const bill = await post(owner, '/api/purchasing/bills', {
      supplierId: supplierC,
      supplierBillNo: 'C-100',
      billDate: '2026-11-26',
      subtotal: '500.00',
      taxTotal: '25.00',
    });
    expect(bill.body).toMatchObject({ total: '525.00', creditApplied: '194.25' });
    ledger = await get(owner, `/api/purchasing/suppliers/${supplierC}/ledger`);
    expect(ledger.body).toMatchObject({ balance: '330.75', unusedCredit: '0.00' });
    expect(ledger.body.openBills).toEqual([
      expect.objectContaining({ supplierBillNo: 'C-100', open: '330.75' }),
    ]);
    // A bill with something credited on it cannot be voided; a new mistaken one can.
    const v1 = await post(owner, `/api/purchasing/bills/${bill.body.id as string}/void`, {
      reason: 'Typed twice',
    });
    expect(v1.status).toBe(409);
    const oops = await post(owner, '/api/purchasing/bills', {
      supplierId: supplierC,
      supplierBillNo: 'C-101',
      billDate: '2026-11-26',
      subtotal: '10.00',
      taxTotal: '0.50',
    });
    const v2 = await post(owner, `/api/purchasing/bills/${oops.body.id as string}/void`, {
      reason: 'Typed twice',
    });
    expect(v2.body.status).toBe('VOID');
    ledger = await get(owner, `/api/purchasing/suppliers/${supplierC}/ledger`);
    expect(ledger.body.balance).toBe('330.75');
  });

  it('refuses GST above the amount and returns of stock that is not there', async () => {
    const gst = await post(owner, '/api/purchasing/bills', {
      supplierId: ids.supplierC,
      supplierBillNo: 'C-102',
      billDate: '2026-11-26',
      subtotal: '10.00',
      taxTotal: '10.01',
    });
    expect(gst.status).toBe(409);
    const none = await post(owner, '/api/purchasing/returns', {
      supplierId: ids.supplierC,
      lines: [
        {
          skuId: ids.osloWalnut,
          locationId: ids.warehouse,
          condition: 'DAMAGED',
          quantity: 5,
          unitCost: '1.00',
        },
      ],
    });
    expect(none.status).toBe(409);
  });
});

describe('permissions and database rules', () => {
  it('only people with Purchasing get in (Cashier refused)', async () => {
    for (const url of [
      '/api/purchasing/orders',
      '/api/purchasing/suppliers',
      '/api/purchasing/payments',
    ]) {
      expect((await get(ayesha, url)).status).toBe(403);
    }
    expect((await post(ayesha, '/api/purchasing/suppliers', { name: 'Nope' })).status).toBe(403);
  });

  it('adds and changes a supplier (names unique)', async () => {
    const r = await post(owner, '/api/purchasing/suppliers', {
      name: 'Prairie Mattress Co.',
      email: 'sales@prairie.example',
      gstNumber: '123456789RT0001',
    });
    expect(r.status).toBe(201);
    const dup = await post(owner, '/api/purchasing/suppliers', { name: 'prairie mattress co.' });
    expect(dup.status).toBe(409);
    const off = await put(owner, `/api/purchasing/suppliers/${r.body.id as string}`, {
      name: 'Prairie Mattress Co.',
      isActive: false,
    });
    expect(off.status).toBe(200);
    const po = await post(owner, '/api/purchasing/orders', {
      supplierId: r.body.id,
      lines: [{ skuId: ids.luna, quantity: 1, unitCost: '1' }],
    });
    expect(po.status).toBe(409);
  });

  it('the database refuses wrong bill totals, changes to a bill, and deletes', async () => {
    const bill = await t.prisma.supplierBill.findFirstOrThrow({
      where: { supplierBillNo: 'PI-2287' },
    });
    await expect(
      t.prisma.$executeRaw`UPDATE "SupplierBill" SET subtotal = 1 WHERE id = ${bill.id}::uuid`,
    ).rejects.toThrow(/BILL_FROZEN|SupplierBill_totals/);
    await expect(
      t.prisma
        .$executeRaw`UPDATE "SupplierBill" SET "amountPaid" = total + 1 WHERE id = ${bill.id}::uuid`,
    ).rejects.toThrow(/SupplierBill_paid_range/);
    await expect(t.prisma.$executeRaw`DELETE FROM "SupplierReturn"`).rejects.toThrow(/NO_DELETE/);
    await expect(t.prisma.$executeRaw`DELETE FROM "SupplierCreditAllocation"`).rejects.toThrow(
      /NO_DELETE/,
    );
    await expect(t.prisma.$executeRaw`UPDATE "GoodsReceiptLine" SET quantity = 9`).rejects.toThrow(
      /APPEND_ONLY/,
    );
    await expect(
      t.prisma.$executeRaw`UPDATE "SupplierCreditAllocation" SET amount = amount + 1000`,
    ).rejects.toThrow(/ALLOCATION_LIMIT/);
  });
});

describe('sample purchasing for "pnpm db:seed" (demo-purchasing.ts)', () => {
  it('adds a part-paid bill for [Supplier B] and a sent order for [Supplier C], once', async () => {
    await expect(seedDemoPurchasing(t.prisma, { NODE_ENV: 'production' })).rejects.toThrow();
    await seedDemoPurchasing(t.prisma, {});
    await seedDemoPurchasing(t.prisma, {}); // runs once only
    const b = await t.prisma.supplier.findUniqueOrThrow({ where: { name: '[Supplier B]' } });
    const ledger = await get(owner, `/api/purchasing/suppliers/${b.id}/ledger`);
    expect(ledger.body.balance).toBe('844.00');
    expect(ledger.body.bills[0]).toMatchObject({
      supplierBillNo: 'PI-2201',
      total: '1344.00',
      status: 'PARTIALLY_PAID',
    });
    const samples = await t.prisma.purchaseOrder.findMany({
      where: { notes: 'Sample purchase order (demo data)' },
    });
    expect(samples.map((s) => s.status).sort()).toEqual(['RECEIVED', 'SENT']);
  });
});
