/**
 * Estimates follow the client's Wave flow (client 2026-12-12):
 * Create (Draft) → Approve draft → Send estimate / Mark as sent (Resend) → Mark as accepted /
 * rejected → Convert to invoice. Each step only at its turn, checked on the server; every step is
 * in the activity log; editing keeps the E-number and goes back to Draft; an estimate never touches
 * stock or the sales reports; the invoice keeps the estimate's prices, discounts, pieces and
 * delivery, says "From estimate E-…" and is due "On receipt".
 */
import { columnDay, shopDate } from '@hcf/core';
import { extractText, getDocumentProxy } from 'unpdf';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DocumentsService } from '../src/sales/documents/documents.service.js';
import { SalesService } from '../src/sales/sales.service.js';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let maria: ReturnType<TestApp['browser']>;
let owner: ReturnType<TestApp['browser']>;
const ids = {
  sarah: '',
  daniel: '',
  milanoGrey: '',
  osloWalnut: '',
  riaVariant: '',
  riaChair: '',
  riaTable: '',
  riaChairSku: '',
};
let today = '';

beforeAll(async () => {
  await useOwnTestDatabase('estimates');
  t = await startTestApp();
  maria = t.browser();
  owner = t.browser();
  await signIn(maria, 'maria', 'maria123');
  await signIn(owner, 'owner', 'owner123');
  const customer = (firstName: string) =>
    t.prisma.customer.findFirstOrThrow({ where: { firstName } });
  ids.sarah = (await customer('Sarah')).id;
  ids.daniel = (await customer('Daniel')).id;
  const sku = (code: string) => t.prisma.sku.findUniqueOrThrow({ where: { code } });
  ids.milanoGrey = (await sku('MIL-3-GRY')).id;
  ids.osloWalnut = (await sku('OSL-CT-WAL')).id;
  const ria = await t.prisma.product.findFirstOrThrow({
    where: { name: 'Ria Dining Collection' },
    include: {
      variants: { where: { isActive: true } },
      setItems: { include: { item: true, skus: true } },
    },
  });
  ids.riaVariant = ria.variants[0]!.id;
  const chair = ria.setItems.find((i) => i.item.name === 'Ria Dining Chair')!;
  ids.riaChair = chair.id;
  ids.riaTable = ria.setItems.find((i) => i.item.name === 'Ria Dining Table')!.id;
  ids.riaChairSku = chair.skus.find((x) => x.variantId === ids.riaVariant)!.skuId;
  // Enough stock to convert (the set's pieces, the sofa and the table).
  const pieceSkus = ria.setItems.flatMap((i) =>
    i.skus.filter((x) => x.variantId === ids.riaVariant).map((x) => x.skuId),
  );
  await t.prisma.stockLevel.updateMany({
    where: { skuId: { in: [...pieceSkus, ids.milanoGrey, ids.osloWalnut] } },
    data: { onHand: { increment: 10 } },
  });
  const settings = await t.prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
  today = shopDate(new Date(), settings.timeZone);
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const put = (agent: typeof owner, url: string, body: object) =>
  agent.put(url).set(APP_HEADER).send(body);

/**
 * Everything a sale allows: a line discount, a bill discount, delivery with a charge, and a set
 * with 3 of its 4 chairs.
 */
const fullCart = (customerId: string) => ({
  customerId,
  lines: [
    {
      kind: 'ITEM',
      skuId: ids.milanoGrey,
      quantity: 1,
      discount: { type: 'PERCENT', value: '10' },
      fulfilment: 'DELIVERY',
    },
    {
      kind: 'SET',
      variantId: ids.riaVariant,
      removedSetItemIds: [],
      setItemQuantities: [{ setItemId: ids.riaChair, quantity: 3 }],
      quantity: 1,
      discount: null,
      fulfilment: 'DELIVERY',
    },
  ],
  billDiscount: { type: 'AMOUNT', value: '25' },
  deliveryCharge: '79.00',
});

const stockSnapshot = async () => {
  const levels = await t.prisma.stockLevel.findMany({
    orderBy: [{ skuId: 'asc' }, { locationId: 'asc' }],
  });
  const reservations = await t.prisma.stockReservation.count();
  const movements = await t.prisma.stockMovement.count();
  return {
    levels: levels.map((l) => `${l.skuId}:${l.locationId}:${l.onHand}`),
    reservations,
    movements,
  };
};
const salesReport = async () =>
  (await owner.get(`/api/reports/sales?from=${today}&to=${today}`)).body.totals as {
    invoices: number;
    total: string;
  };
const status = (id: string, next: string) =>
  post(maria, `/api/quotations/${id}/status`, { status: next });
type Detail = Awaited<ReturnType<SalesService['quotationDetail']>>;
const detail = async (id: string) => (await maria.get(`/api/quotations/${id}`)).body as Detail;
const pdfText = async (kind: string, id: string) => {
  const res = await owner.get(`/api/documents/${kind}/${id}.pdf`).buffer(true);
  const doc = await getDocumentProxy(new Uint8Array(res.body as Buffer));
  return (await extractText(doc, { mergePages: true })).text.replace(/\s+/g, ' ');
};
const actions = async (id: string) =>
  (
    await t.prisma.activityLog.findMany({
      where: { entityType: 'Quotation', entityId: id },
      orderBy: { id: 'asc' },
    })
  ).map((r) => r.action);

describe('Estimates — the Wave flow (client 2026-12-12)', () => {
  it('create → approve → send → resend → accept → convert: same total, each step logged, stock and reports untouched until the invoice', async () => {
    const stockBefore = await stockSnapshot();
    const reportBefore = await salesReport();
    const priced = await post(maria, '/api/sales/price', fullCart(ids.sarah));
    expect(priced.status).toBe(200);

    const made = await post(maria, '/api/quotations', {
      ...fullCart(ids.sarah),
      validUntil: null,
    });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    let d = await detail(id);
    expect(d.status).toBe('DRAFT');
    expect(d.totals.total).toBe(priced.body.totals.total);
    expect(d.validUntil > today).toBe(true);
    expect(d.lines[1]!.description).toMatch(/3 of 4 Ria Dining Chair/);
    expect(d.steps.created.by).toBeTruthy();
    expect([d.steps.approved, d.steps.sent, d.steps.decided]).toEqual([null, null, null]);
    expect(d.canEdit).toBe(true);

    // An estimate never changes stock and is never a sale.
    expect(await stockSnapshot()).toEqual(stockBefore);
    expect(await salesReport()).toEqual(reportBefore);

    // Convert is refused before Accepted (Draft, Approved, Sent).
    const convert = () => post(maria, `/api/quotations/${id}/convert`, {});
    const draftConvert = await convert();
    expect([draftConvert.status, draftConvert.body.code]).toEqual([409, 'NOT_ACCEPTED']);
    // Steps out of turn are refused.
    expect((await status(id, 'SENT')).body.code).toBe('WRONG_STEP');
    expect((await status(id, 'ACCEPTED')).body.code).toBe('WRONG_STEP');
    expect(
      (await post(maria, `/api/quotations/${id}/send`, { to: 'sarah@example.com' })).body.code,
    ).toBe('WRONG_STEP');

    // Nor can a Draft leave by the general email address.
    const draftEmail = await post(maria, '/api/email', {
      kind: 'quotation',
      id,
      to: 'sarah@example.com',
    });
    expect([draftEmail.status, draftEmail.body.code]).toEqual([409, 'WRONG_STEP']);
    expect(await t.prisma.outboxEvent.count({ where: { entity: 'Email', entityId: id } })).toBe(0);

    expect((await status(id, 'APPROVED')).status).toBe(200);
    d = await detail(id);
    expect(d.status).toBe('APPROVED');
    expect(d.steps.approved!.by).toBe('Maria S.');
    expect((await convert()).body.code).toBe('NOT_ACCEPTED');
    expect((await status(id, 'APPROVED')).body.code).toBe('WRONG_STEP');

    // Send estimate = email the PDF (queued), then it is Sent.
    const sent = await post(maria, `/api/quotations/${id}/send`, { to: 'sarah@example.com' });
    expect(sent.status).toBe(200);
    expect(sent.body.email.status).toBe('QUEUED');
    d = await detail(id);
    expect(d.status).toBe('SENT');
    expect(d.steps.sent!.by).toBe('Maria S.');
    expect((await convert()).body.code).toBe('NOT_ACCEPTED');
    // Resend estimate.
    expect(
      (await post(maria, `/api/quotations/${id}/send`, { to: 'sarah@example.com' })).status,
    ).toBe(200);
    expect(await t.prisma.outboxEvent.count({ where: { entity: 'Email', entityId: id } })).toBe(2);

    expect((await status(id, 'ACCEPTED')).status).toBe(200);
    d = await detail(id);
    expect([d.status, d.canEdit]).toEqual(['ACCEPTED', false]);
    expect(d.steps.decided!.by).toBe('Maria S.');
    // Accepted is locked: no edit.
    const edit = await put(maria, `/api/quotations/${id}`, fullCart(ids.sarah));
    expect([edit.status, edit.body.code]).toEqual([409, 'ESTIMATE_LOCKED']);
    expect((await maria.get(`/api/quotations/${id}/cart`)).body.code).toBe('ESTIMATE_LOCKED');
    expect(await stockSnapshot()).toEqual(stockBefore);

    const inv = await convert();
    expect(inv.status).toBe(201);
    const invoice = await t.prisma.invoice.findUniqueOrThrow({
      where: { id: inv.body.id as string },
      include: { lines: { include: { components: true } } },
    });
    // Same total, discounts, delivery charge and pieces.
    expect(invoice.total.toFixed(2)).toBe(d.totals.total);
    expect(invoice.discountTotal.toFixed(2)).toBe(priced.body.totals.discountTotal);
    expect(invoice.deliveryCharge.toFixed(2)).toBe('79.00');
    expect(invoice.quotationId).toBe(id);
    const chairs = invoice.lines
      .flatMap((l) => l.components)
      .find((c) => c.skuId === ids.riaChairSku)!;
    expect(chairs.quantity).toBe(3);
    expect(invoice.lines.every((l) => l.fulfilment === 'DELIVERY')).toBe(true);
    // Payment due "On receipt" = the invoice date: not printed (client 2026-12-27).
    expect(columnDay(invoice.paymentDueDate)).toBe(today);
    const text = await pdfText('invoice', invoice.id);
    expect(text).not.toContain('Payment Due');
    expect(text).toContain(`From Estimate: E-${made.body.number as number}`);

    d = await detail(id);
    expect(d.status).toBe('CONVERTED');
    expect(d.invoice).toEqual({ id: invoice.id, label: `#${invoice.number}` });
    expect(d.steps.converted!.by).toBe('Maria S.');
    expect((await maria.get(`/api/invoices/${invoice.id}`)).body.quotation.id).toBe(id);
    expect((await convert()).body.code).toBe('ALREADY_CONVERTED');

    // The invoice is a sale: now it counts.
    expect((await salesReport()).invoices).toBe(reportBefore.invoices + 1);
    expect(await actions(id)).toEqual([
      'ESTIMATE_CREATED',
      'ESTIMATE_APPROVED',
      'ESTIMATE_SENT',
      'ESTIMATE_RESENT',
      'ESTIMATE_ACCEPTED',
      'ESTIMATE_CONVERTED',
    ]);
  });

  it('Mark as sent; Edit after Sent goes back to Draft with the same E-number, "Revised" on the PDF', async () => {
    const made = await post(maria, '/api/quotations', fullCart(ids.sarah));
    const id = made.body.id as string;
    await status(id, 'APPROVED');
    expect((await status(id, 'SENT')).status).toBe(200);
    expect((await detail(id)).status).toBe('SENT');

    const cart = await maria.get(`/api/quotations/${id}/cart`);
    expect(cart.status).toBe(200);
    expect(cart.body.cart.lines).toHaveLength(2);
    expect(cart.body.cart.billDiscount).toEqual({ type: 'AMOUNT', value: '25' });
    expect(cart.body.cart.lines[1].setItemQuantities).toEqual([
      { setItemId: ids.riaChair, quantity: 3 },
    ]);

    const counterBefore = await t.prisma.documentCounter.findUniqueOrThrow({
      where: { key: 'ESTIMATE' },
    });
    const changed = {
      customerId: ids.daniel,
      lines: [
        {
          kind: 'ITEM',
          skuId: ids.osloWalnut,
          quantity: 2,
          discount: null,
          fulfilment: 'PICKUP',
        },
      ],
      billDiscount: null,
      deliveryCharge: '0',
    };
    const edited = await put(maria, `/api/quotations/${id}`, changed);
    expect(edited.status).toBe(200);
    expect(edited.body.number).toBe(made.body.number);
    expect(
      (await t.prisma.documentCounter.findUniqueOrThrow({ where: { key: 'ESTIMATE' } })).nextNumber,
    ).toBe(counterBefore.nextNumber); // no new number used
    const d = await detail(id);
    expect(d.status).toBe('DRAFT');
    expect(d.label).toBe(`E-${made.body.number as number}`);
    expect(d.customer.id).toBe(ids.daniel);
    expect(d.lines).toHaveLength(1);
    expect(d.revisedAt).toBeTruthy();
    expect([d.steps.approved, d.steps.sent, d.steps.decided]).toEqual([null, null, null]);
    const text = await pdfText('quotation', id);
    expect(text).toMatch(/Revised: \d{4}-\d{2}-\d{2}/);

    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'ESTIMATE_EDITED', entityId: id },
    });
    expect(log.details).toMatchObject({ statusBefore: 'SENT' });
    expect((log.details as { linesBefore: unknown[] }).linesBefore).toHaveLength(2);
    // Approve again from the start.
    expect((await status(id, 'ACCEPTED')).body.code).toBe('WRONG_STEP');
    expect((await post(maria, `/api/quotations/${id}/convert`, {})).body.code).toBe('NOT_ACCEPTED');
    expect((await status(id, 'APPROVED')).status).toBe(200);
  });

  it('the guaranteed price holds when the cost rises, even with "Block" below the minimum profit', async () => {
    const cart = {
      customerId: ids.sarah,
      lines: [
        {
          kind: 'ITEM',
          skuId: ids.osloWalnut,
          quantity: 1,
          discount: null,
          fulfilment: 'PICKUP',
        },
      ],
      billDiscount: null,
      deliveryCharge: '0',
    };
    const made = await post(maria, '/api/quotations', { ...cart, validUntil: null });
    const id = made.body.id as string;
    for (const step of ['APPROVED', 'SENT', 'ACCEPTED'])
      expect((await status(id, step)).status).toBe(200);
    const total = (await detail(id)).totals.total;

    const sku = await t.prisma.sku.findUniqueOrThrow({ where: { id: ids.osloWalnut } });
    const before = await t.prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    await t.prisma.sku.update({ where: { id: sku.id }, data: { avgCost: sku.price } });
    await t.prisma.businessSettings.update({
      where: { id: 1 },
      data: { belowFloorAction: 'BLOCK' },
    });
    try {
      // A new sale at that price is blocked; the accepted estimate still becomes an invoice.
      const sale = await post(maria, '/api/sales', cart);
      expect(sale.status).toBe(409);
      const inv = await post(maria, `/api/quotations/${id}/convert`, {});
      expect(inv.status, JSON.stringify(inv.body)).toBe(201);
      const saved = await t.prisma.invoice.findUniqueOrThrow({
        where: { id: inv.body.id as string },
      });
      expect(saved.total.toFixed(2)).toBe(total);
    } finally {
      await t.prisma.sku.update({ where: { id: sku.id }, data: { avgCost: sku.avgCost } });
      await t.prisma.businessSettings.update({
        where: { id: 1 },
        data: { belowFloorAction: before.belowFloorAction },
      });
    }
  });

  it('Mark as rejected locks it; a payment due date can be chosen when converting', async () => {
    const a = (await post(maria, '/api/quotations', fullCart(ids.sarah))).body.id as string;
    await status(a, 'APPROVED');
    await status(a, 'SENT');
    expect((await status(a, 'REJECTED')).status).toBe(200);
    const d = await detail(a);
    expect([d.status, d.canEdit]).toEqual(['REJECTED', false]);
    expect((await post(maria, `/api/quotations/${a}/convert`, {})).body.code).toBe('REJECTED');
    expect(
      await t.prisma.activityLog.count({ where: { action: 'ESTIMATE_REJECTED', entityId: a } }),
    ).toBe(1);

    const b = (await post(maria, '/api/quotations', fullCart(ids.sarah))).body.id as string;
    for (const s of ['APPROVED', 'SENT', 'ACCEPTED']) await status(b, s);
    const inv = await post(maria, `/api/quotations/${b}/convert`, {
      paymentDueDate: '2099-01-31',
    });
    expect(inv.status).toBe(201);
    const invoice = await t.prisma.invoice.findUniqueOrThrow({ where: { id: inv.body.id } });
    expect(columnDay(invoice.paymentDueDate)).toBe('2099-01-31');
  });

  it('expired: the steps wait for a new valid-until date, which brings back the last step', async () => {
    const id = (await post(maria, '/api/quotations', fullCart(ids.sarah))).body.id as string;
    await status(id, 'APPROVED');
    await status(id, 'SENT');
    await t.prisma.quotation.update({
      where: { id },
      data: { validUntil: new Date('2026-01-01T00:00:00Z') },
    });
    expect((await detail(id)).status).toBe('EXPIRED');
    expect((await status(id, 'ACCEPTED')).body.code).toBe('QUOTATION_EXPIRED');
    expect(await t.app.get(SalesService).expireQuotations()).toBeGreaterThanOrEqual(1);
    const past = await maria
      .patch(`/api/quotations/${id}/valid-until`)
      .set(APP_HEADER)
      .send({ validUntil: '2026-01-02' });
    expect(past.body.code).toBe('BAD_DATE');
    const ok = await maria
      .patch(`/api/quotations/${id}/valid-until`)
      .set(APP_HEADER)
      .send({ validUntil: '2099-06-30' });
    expect([ok.status, ok.body.status]).toEqual([200, 'SENT']);
    const d = await detail(id);
    expect([d.status, d.validUntil]).toEqual(['SENT', '2099-06-30']);
    expect(
      await t.prisma.activityLog.count({ where: { action: 'ESTIMATE_VALID_UNTIL', entityId: id } }),
    ).toBe(1);
  });

  it('the Estimates list: Draft / Sent / Accepted / All with number, customer, total, valid until, status', async () => {
    const list = async (filter: string) =>
      (await maria.get(`/api/quotations?filter=${filter}`)).body.rows as {
        label: string;
        customer: string;
        total: string;
        validUntil: string;
        status: string;
      }[];
    const all = await list('all');
    expect(all.length).toBeGreaterThanOrEqual(5);
    expect(Object.keys(all[0]!)).toEqual(
      expect.arrayContaining(['label', 'customer', 'total', 'validUntil', 'status']),
    );
    expect((await list('draft')).every((r) => ['DRAFT', 'APPROVED'].includes(r.status))).toBe(true);
    expect((await list('sent')).every((r) => r.status === 'SENT')).toBe(true);
    expect((await list('accepted')).every((r) => r.status === 'ACCEPTED')).toBe(true);
    expect(all.some((r) => r.status === 'CONVERTED')).toBe(true);
    expect(all.some((r) => r.status === 'REJECTED')).toBe(true);
    const search = await maria.get('/api/quotations?filter=all&search=Daniel');
    expect(
      (search.body.rows as { customer: string }[]).every((r) => /Daniel/.test(r.customer)),
    ).toBe(true);
  });

  it('older quotations (Q-…) stay read-only', async () => {
    const html = await t.app
      .get(DocumentsService)
      .html(
        'quotation',
        (await t.prisma.quotation.findFirstOrThrow({ where: { kind: 'ESTIMATE' } })).id,
      );
    expect(html.html).toContain('ESTIMATE');
    const old = await t.prisma.quotation.create({
      data: {
        kind: 'QUOTATION',
        number: 999,
        customerId: ids.sarah,
        validUntil: new Date('2099-01-01T00:00:00Z'),
        itemsTotal: '10.00',
        discountTotal: '0.00',
        deliveryCharge: '0.00',
        subtotal: '10.00',
        taxRatePct: '5',
        taxTotal: '0.50',
        total: '10.50',
        createdById: (await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).id,
      },
    });
    expect((await status(old.id, 'APPROVED')).body.code).toBe('READ_ONLY');
  });
});
