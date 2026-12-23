/**
 * A note on a product or set line (owner 2026-12-23): typed on the selected cart line, saved with
 * the invoice / estimate line (InvoiceLine.note, QuotationLine.note), printed under the line.
 * It never changes a price, the GST or the stock.
 */
import { extractText, getDocumentProxy } from 'unpdf';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
type Agent = ReturnType<TestApp['browser']>;
let owner: Agent;
let maria: Agent;
const ids = { sarah: '', milano: '', sofaGrey: '', warehouse: '' };

beforeAll(async () => {
  await useOwnTestDatabase('linenotes');
  t = await startTestApp();
  [owner, maria] = [t.browser(), t.browser()];
  await signIn(owner, 'owner', 'owner123');
  await signIn(maria, 'maria', 'maria123');
  const p = t.prisma;
  ids.sarah = (await p.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  ids.milano = (await p.sku.findUniqueOrThrow({ where: { code: 'MIL-3-GRY' } })).id;
  ids.warehouse = (await p.location.findUniqueOrThrow({ where: { name: 'Warehouse' } })).id;
  const sofa = await p.product.findFirstOrThrow({
    where: { name: 'Modern Sofa Set' },
    include: { variants: true, setItems: { include: { item: { include: { skus: true } } } } },
  });
  ids.sofaGrey = sofa.variants.find((v) => v.name === 'Grey')!.id;
  const pieceSkus = sofa.setItems.flatMap((i) => i.item.skus.map((s) => s.id));
  await p.stockLevel.updateMany({
    where: { skuId: { in: [ids.milano, ...pieceSkus] }, locationId: ids.warehouse },
    data: { onHand: { increment: 10 } },
  });
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const post = (agent: Agent, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const sofa = (note?: string | null) => ({
  kind: 'ITEM',
  skuId: ids.milano,
  quantity: 1,
  discount: null,
  fulfilment: 'PICKUP',
  ...(note === undefined ? {} : { note }),
});
const sofaSet = (note: string | null) => ({
  kind: 'SET',
  variantId: ids.sofaGrey,
  removedSetItemIds: [],
  setItemQuantities: [],
  quantity: 1,
  discount: null,
  fulfilment: 'PICKUP',
  note,
});
const cart = (lines: object[]) => ({
  customerId: ids.sarah,
  lines,
  billDiscount: null,
  deliveryCharge: '0',
});
const pdfText = async (kind: string, id: string) => {
  const res = await owner.get(`/api/documents/${kind}/${id}.pdf`).buffer(true);
  expect(res.status, `${kind}: ${JSON.stringify(res.body)}`).toBe(200);
  const doc = await getDocumentProxy(new Uint8Array(res.body as Buffer));
  return (await extractText(doc, { mergePages: true })).text.replace(/\s+/g, ' ');
};

const notes = (body: { lines: { note: string | null }[] }) => body.lines.map((l) => l.note);

describe('a note on a product or set line', () => {
  it('is priced back with the line and changes no money', async () => {
    const plain = await post(owner, '/api/sales/price', cart([sofa(), sofaSet(null)]));
    const noted = await post(
      owner,
      '/api/sales/price',
      cart([sofa('  Legs in black  '), sofaSet('Deliver the chair first')]),
    );
    expect(noted.status, JSON.stringify(noted.body)).toBe(200);
    expect(notes(noted.body)).toEqual(['Legs in black', 'Deliver the chair first']);
    expect(notes(plain.body)).toEqual([null, null]);
    expect(noted.body.totals).toEqual(plain.body.totals);
    // An empty note is no note.
    const empty = await post(owner, '/api/sales/price', cart([sofa('   ')]));
    expect(empty.body.lines[0].note).toBeNull();
  });

  it('is at most 200 characters', async () => {
    const r = await post(owner, '/api/sales/price', cart([sofa('x'.repeat(201))]));
    expect(r.status).toBe(400);
  });

  it('is saved with the invoice line, shown on the invoice and printed under the line', async () => {
    const r = await post(
      owner,
      '/api/sales',
      cart([sofa('Legs in black'), sofaSet('Deliver the chair first')]),
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const id = r.body.id as string;
    const lines = await t.prisma.invoiceLine.findMany({
      where: { invoiceId: id },
      orderBy: { lineNo: 'asc' },
    });
    expect(lines.map((l) => l.note)).toEqual(['Legs in black', 'Deliver the chair first']);
    const detail = (await owner.get(`/api/invoices/${id}`)).body as {
      lines: { note: string | null }[];
    };
    expect(detail.lines.map((l) => l.note)).toEqual(['Legs in black', 'Deliver the chair first']);
    const invoice = await pdfText('invoice', id);
    expect(invoice).toContain('Note: Legs in black');
    expect(invoice).toContain('Note: Deliver the chair first');
    expect(await pdfText('thermal', id)).toContain('Milano Sofa 3-Seater Legs in black');
  });

  it('is kept on an estimate, comes back in its cart and goes onto the invoice made from it', async () => {
    const q = await post(maria, '/api/quotations', {
      ...cart([sofa('Legs in black')]),
      approvalToken: null,
      estimateId: null,
      validUntil: null,
    });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    const id = q.body.id as string;
    const saved = await t.prisma.quotationLine.findFirstOrThrow({ where: { quotationId: id } });
    expect(saved.note).toBe('Legs in black');
    expect(await pdfText('quotation', id)).toContain('Legs in black');
    const back = (await maria.get(`/api/quotations/${id}/cart`)).body as {
      cart: { lines: { note?: string | null }[] };
    };
    expect(back.cart.lines[0]!.note).toBe('Legs in black');
    for (const status of ['APPROVED', 'SENT', 'ACCEPTED'])
      expect((await post(maria, `/api/quotations/${id}/status`, { status })).status).toBe(200);
    const made = await post(maria, `/api/quotations/${id}/convert`, { fulfilment: ['PICKUP'] });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const line = await t.prisma.invoiceLine.findFirstOrThrow({
      where: { invoiceId: made.body.id as string },
    });
    expect(line.note).toBe('Legs in black');
  });
});
