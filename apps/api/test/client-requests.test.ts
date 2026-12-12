/**
 * Client change requests (owner approved, 2026-12-08), through the API:
 *  1. "+ Add new category" from the product form (PRODUCTS_MANAGE).
 *  2. One delivery per sale: a sale whose items are all "Delivery" gets one delivery note with every
 *     item and one delivery charge.
 *  5. A supplier's payments: date, amount, method, reference, recorded by, total paid (PURCHASING).
 *  6. Supplier files: PDF / Word / Excel / pictures up to 20 MB, kept in DATA_DIR, opened or
 *     downloaded any time, deactivated but never deleted (PURCHASING).
 *  8. Delivery companies: email, address and notes; chosen when the delivery is scheduled; shown
 *     on the invoice and the delivery note.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanFileName,
  MAX_SUPPLIER_FILE_BYTES,
  supplierFileType,
} from '../src/purchasing/supplier-files.service.js';
import { deliveredBy } from '../src/sales/documents/documents.service.js';
import { deliveryNoteHtml, invoiceHtml } from '../src/sales/documents/templates.js';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;
let owner: ReturnType<TestApp['browser']>;
let ayesha: ReturnType<TestApp['browser']>;
const ids = { sarah: '', milano: '', oslo: '', supplier: '', company: '' };

const post = (agent: typeof owner, url: string, body: object) =>
  agent.post(url).set(APP_HEADER).send(body);
const get = (agent: typeof owner, url: string) => agent.get(url).set(APP_HEADER);

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

beforeAll(async () => {
  await useOwnTestDatabase('clientrequests');
  t = await startTestApp();
  owner = t.browser();
  ayesha = t.browser();
  await signIn(owner, 'owner', 'owner123');
  await signIn(ayesha, 'ayesha', 'ayesha123');
  ids.sarah = (await t.prisma.customer.findFirstOrThrow({ where: { firstName: 'Sarah' } })).id;
  ids.milano = (await t.prisma.sku.findUniqueOrThrow({ where: { code: 'MIL-3-GRY' } })).id;
  ids.oslo = (
    await t.prisma.sku.findFirstOrThrow({ where: { code: { startsWith: 'OSL-CT' } } })
  ).id;
  ids.supplier = (
    await t.prisma.supplier.create({
      data: { name: 'Westwood Furniture Ltd.', contactName: 'Raj Patel', phone: '(403) 555-0110' },
    })
  ).id;
});
afterAll(async () => {
  await t.close();
  process.env.DATABASE_URL = sharedDatabase;
});

describe('1. Add a new category from the product form', () => {
  it('creates the category by name (people who add products may)', async () => {
    const r = await post(owner, '/api/categories', { name: 'Massage Chairs' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const c = await t.prisma.category.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(c).toMatchObject({ name: 'Massage Chairs', isActive: true, usesDimensions: true });
    const log = await t.prisma.activityLog.findFirst({
      where: { entityType: 'Category', entityId: c.id },
    });
    expect(log).not.toBeNull();
  });

  it('beds-like categories take sizes; a second "massage chairs" is refused', async () => {
    const r = await post(owner, '/api/categories', {
      name: 'Day beds',
      usesDimensions: false,
      sizeOptions: ['Twin', 'Full'],
    });
    expect(r.status).toBe(201);
    expect(await t.prisma.category.findUniqueOrThrow({ where: { id: r.body.id } })).toMatchObject({
      usesDimensions: false,
      sizeOptions: ['Twin', 'Full'],
    });
    const twin = await post(owner, '/api/categories', { name: 'massage chairs' });
    expect(twin.status).toBe(400);
    expect(twin.body.message).toContain('already a category');
  });

  it('is refused without PRODUCTS_MANAGE (Cashier)', async () => {
    const r = await post(ayesha, '/api/categories', { name: 'Not allowed' });
    expect(r.status).toBe(403);
  });
});

describe('2. One delivery per sale', () => {
  it('two delivery items + a date → one delivery note with both, one $79 charge', async () => {
    const r = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [
        { kind: 'ITEM', skuId: ids.milano, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
        { kind: 'ITEM', skuId: ids.oslo, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
      ],
      billDiscount: null,
      deliveryCharge: '79',
      delivery: { date: '2026-12-15', windowStart: '10:00', windowEnd: '14:00' },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const deliveries = await t.prisma.delivery.findMany({
      where: { invoiceId: r.body.id },
      include: { items: true },
    });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]!.type).toBe('DELIVERY');
    expect(deliveries[0]!.items).toHaveLength(2);
    const invoice = await t.prisma.invoice.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(invoice.deliveryCharge.toFixed(2)).toBe('79.00');
    // The invoice screen lists the delivery charge once among its lines.
    const detail = await get(ayesha, `/api/invoices/${r.body.id}`);
    expect(detail.status).toBe(200);
    expect(
      (detail.body as { deliveries: { type: string }[] }).deliveries.filter(
        (d) => d.type === 'DELIVERY',
      ),
    ).toHaveLength(1);
  });
});

describe('5. Payments to a supplier', () => {
  it('lists every payment with method, reference and who recorded it, and the total paid', async () => {
    const bill = await post(owner, '/api/purchasing/bills', {
      supplierId: ids.supplier,
      supplierBillNo: 'WW-1001',
      billDate: '2026-12-01',
      subtotal: '1000.00',
      taxTotal: '50.00',
    });
    expect(bill.status, JSON.stringify(bill.body)).toBe(201);
    for (const [amount, method, reference] of [
      ['300.00', 'ETRANSFER', 'ET-5521'],
      ['200.50', 'CHEQUE', 'Cheque 118'],
    ] as const) {
      const r = await post(owner, '/api/purchasing/payments', {
        supplierId: ids.supplier,
        paidAt: '2026-12-05',
        method,
        amount,
        reference,
        billIds: [bill.body.id],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    const r = await get(owner, `/api/purchasing/suppliers/${ids.supplier}/payments`);
    expect(r.status).toBe(200);
    expect(r.body.totalPaid).toBe('500.50');
    expect(r.body.payments).toHaveLength(2);
    expect(r.body.payments[0]).toMatchObject({
      date: '2026-12-05',
      by: expect.any(String),
      bills: ['WW-1001'],
    });
    const refs = (r.body as { payments: { reference: string }[] }).payments.map((p) => p.reference);
    expect(refs.sort()).toEqual(['Cheque 118', 'ET-5521']);
  });

  it('needs PURCHASING', async () => {
    expect((await get(ayesha, `/api/purchasing/suppliers/${ids.supplier}/payments`)).status).toBe(
      403,
    );
  });
});

describe('6. Supplier files', () => {
  it('knows the file type by its contents', () => {
    expect(supplierFileType(PDF, 'list.pdf').extension).toBe('pdf');
    // A PDF renamed to .docx is still a PDF; a text file called .pdf is refused.
    expect(supplierFileType(PDF, 'list.docx').extension).toBe('pdf');
    expect(() => supplierFileType(Buffer.from('hello'), 'list.pdf')).toThrow(/Upload a PDF/);
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('xl/sheet1')]);
    expect(supplierFileType(zip, 'goods.xlsx').mimeType).toContain('spreadsheetml');
    expect(() => supplierFileType(zip, 'goods.zip')).toThrow(/Upload a PDF/);
    const word = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('word/doc')]);
    expect(supplierFileType(word, 'goods.docx').extension).toBe('docx');
    const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]);
    expect(supplierFileType(ole, 'old.xls').extension).toBe('xls');
    expect(supplierFileType(ole, 'old.doc').extension).toBe('doc');
    // Only PDF, Word, Excel, JPG and PNG (owner, 2026-12-08): no CSV, WEBP, GIF or programs.
    expect(() => supplierFileType(Buffer.from('code,name\nA1,Sofa\n'), 'goods.csv')).toThrow(
      /Upload a PDF, Word or Excel file, or a JPG or PNG picture/,
    );
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
    expect(() => supplierFileType(webp, 'photo.webp')).toThrow(/Upload a PDF/);
    expect(() => supplierFileType(Buffer.from('GIF89a'), 'photo.gif')).toThrow(/Upload a PDF/);
    // A program renamed to .pdf / .xlsx is refused: the real type comes from the first bytes.
    const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]);
    expect(() => supplierFileType(exe, 'price-list.pdf')).toThrow(/Upload a PDF/);
    expect(() => supplierFileType(exe, 'price-list.xlsx')).toThrow(/Upload a PDF/);
    // A ZIP called .xlsx with no Excel sheet inside is refused.
    const plainZip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('a.txt')]);
    expect(() => supplierFileType(plainZip, 'goods.xlsx')).toThrow(/Upload a PDF/);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    expect(supplierFileType(png, 'shelf.png').mimeType).toBe('image/png');
    expect(() => supplierFileType(Buffer.alloc(0), 'x.pdf')).toThrow(/empty/);
    expect(() =>
      supplierFileType(Buffer.concat([PDF, Buffer.alloc(MAX_SUPPLIER_FILE_BYTES)]), 'big.pdf'),
    ).toThrow(/20 MB/);
    expect(supplierFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'p.jpg').extension).toBe('jpg');
    expect(cleanFileName('C:\\Users\\raj\\Price list.pdf')).toBe('Price list.pdf');
    // A UTF-8 name as the upload library reads it (Latin-1) is turned back.
    expect(cleanFileName(Buffer.from('Liste de prix été.pdf', 'utf8').toString('latin1'))).toBe(
      'Liste de prix été.pdf',
    );
  });

  let fileId = '';
  it('uploads, lists and opens a file; it is saved in DATA_DIR as an Asset', async () => {
    const r = await owner
      .post(`/api/purchasing/suppliers/${ids.supplier}/files`)
      .set(APP_HEADER)
      .field('note', 'Price list 2027')
      .attach('file', PDF, { filename: 'Westwood goods.pdf', contentType: 'application/pdf' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    fileId = r.body.id;
    const list = await get(owner, `/api/purchasing/suppliers/${ids.supplier}/files`);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      fileName: 'Westwood goods.pdf',
      note: 'Price list 2027',
      mimeType: 'application/pdf',
      isActive: true,
    });
    const open = await get(owner, `/api/purchasing/supplier-files/${fileId}`);
    expect(open.status).toBe(200);
    expect(open.headers['content-type']).toContain('application/pdf');
    expect(open.headers['content-disposition']).toMatch(/^inline;/);
    expect(Buffer.from(open.body as Buffer).equals(PDF)).toBe(true);
    const download = await get(owner, `/api/purchasing/supplier-files/${fileId}?download=1`);
    expect(download.headers['content-disposition']).toMatch(/^attachment;.*Westwood goods\.pdf/);
    const saved = await t.prisma.supplierFile.findUniqueOrThrow({
      where: { id: fileId },
      include: { asset: true },
    });
    expect(saved.asset.storagePath).toMatch(/^assets\/supplier-/);
    expect(
      await t.prisma.activityLog.count({ where: { action: 'SUPPLIER_FILE_ADDED' } }),
    ).toBeGreaterThan(0);
  });

  it('refuses other files', async () => {
    const r = await owner
      .post(`/api/purchasing/suppliers/${ids.supplier}/files`)
      .set(APP_HEADER)
      .attach('file', Buffer.from('MZ\x90\x00'), { filename: 'setup.exe' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('FILE_NOT_ALLOWED');
    // A CSV and a program renamed to .pdf are refused too; nothing is saved.
    const before = await t.prisma.supplierFile.count();
    const csv = await owner
      .post(`/api/purchasing/suppliers/${ids.supplier}/files`)
      .set(APP_HEADER)
      .attach('file', Buffer.from('code,name\nA1,Sofa\n'), { filename: 'goods.csv' });
    expect(csv.status).toBe(400);
    const fake = await owner
      .post(`/api/purchasing/suppliers/${ids.supplier}/files`)
      .set(APP_HEADER)
      .attach('file', Buffer.from('MZ\x90\x00'), {
        filename: 'price-list.pdf',
        contentType: 'application/pdf',
      });
    expect(fake.status).toBe(400);
    expect(fake.body.code).toBe('FILE_NOT_ALLOWED');
    // Over 20 MB: refused before it is kept.
    const big = await owner
      .post(`/api/purchasing/suppliers/${ids.supplier}/files`)
      .set(APP_HEADER)
      .attach('file', Buffer.concat([PDF, Buffer.alloc(MAX_SUPPLIER_FILE_BYTES)]), {
        filename: 'catalogue.pdf',
      });
    expect(big.status).toBe(413);
    expect(await t.prisma.supplierFile.count()).toBe(before);
  });

  it('deactivates and shows again; still opens; never deleted (database refuses)', async () => {
    const off = await post(owner, `/api/purchasing/supplier-files/${fileId}/active`, {
      isActive: false,
    });
    expect(off.status).toBe(201);
    const list = await get(owner, `/api/purchasing/suppliers/${ids.supplier}/files`);
    expect(list.body[0]).toMatchObject({ isActive: false, deactivatedBy: expect.any(String) });
    expect((await get(owner, `/api/purchasing/supplier-files/${fileId}`)).status).toBe(200);
    await post(owner, `/api/purchasing/supplier-files/${fileId}/active`, { isActive: true });
    expect(
      (await t.prisma.supplierFile.findUniqueOrThrow({ where: { id: fileId } })).isActive,
    ).toBe(true);
    await expect(t.prisma.supplierFile.delete({ where: { id: fileId } })).rejects.toThrow(
      /NO_DELETE/,
    );
  });

  it('needs PURCHASING', async () => {
    expect((await get(ayesha, `/api/purchasing/suppliers/${ids.supplier}/files`)).status).toBe(403);
    expect((await get(ayesha, `/api/purchasing/supplier-files/${fileId}`)).status).toBe(403);
  });
});

describe('8. Delivery companies', () => {
  it('saves email, address and notes in Settings → Delivery people', async () => {
    const r = await post(owner, '/api/settings/delivery-people', {
      name: 'Swift Movers Ltd.',
      phone: '(403) 555-0101',
      kind: 'COMPANY',
      email: 'dispatch@swiftmovers.example',
      address: '12 Industrial Way NE, Calgary',
      notes: 'Book 2 days ahead',
      defaultPay: '95.00',
      isActive: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const p = await t.prisma.deliveryPerson.findFirstOrThrow({
      where: { name: 'Swift Movers Ltd.' },
    });
    expect(p).toMatchObject({
      email: 'dispatch@swiftmovers.example',
      address: '12 Industrial Way NE, Calgary',
      notes: 'Book 2 days ahead',
    });
    ids.company = p.id;
    const bad = await post(owner, '/api/settings/delivery-people', {
      name: 'X',
      phone: null,
      kind: 'COMPANY',
      email: 'not-an-email',
      defaultPay: null,
      isActive: true,
    });
    expect(bad.status).toBe(400);
  });

  it('the sale picks the company; invoice and delivery note print it with its phone', async () => {
    const r = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [
        { kind: 'ITEM', skuId: ids.milano, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
      ],
      billDiscount: null,
      deliveryCharge: '79',
      delivery: { date: '2026-12-16', deliveryPersonId: ids.company },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const d = await t.prisma.delivery.findFirstOrThrow({
      where: { invoiceId: r.body.id },
      include: { deliveryPerson: true },
    });
    expect(d.deliveryPerson?.name).toBe('Swift Movers Ltd.');
    expect(d.driverPay?.toFixed(2)).toBe('95.00');
    const people = await get(ayesha, '/api/deliveries/people');
    const list = people.body as { id: string }[];
    expect(list.find((p) => p.id === ids.company)).toMatchObject({
      kind: 'COMPANY',
      phone: '(403) 555-0101',
    });
  });

  it('prints "Delivered by: company · phone" on the invoice and the delivery note', () => {
    expect(deliveredBy({ name: 'Swift Movers Ltd.', phone: '(403) 555-0101' })).toBe(
      'Swift Movers Ltd. · (403) 555-0101',
    );
    expect(deliveredBy({ name: 'Ali R.', phone: null })).toBe('Ali R.');
    expect(deliveredBy(null)).toBeNull();
    const business: Parameters<typeof invoiceHtml>[0] = {
      name: 'Home Comfort Furniture',
      address: 'Calgary, AB',
      phone: null,
      email: null,
      gstNumber: null,
      logoDataUrl: null,
      returnPolicy: '',
      thankYou: null,
    };
    const invoice = invoiceHtml(business, {
      number: 200,
      date: '2026-12-08',
      servedBy: 'Ayesha K.',
      customer: { name: 'Sarah Thompson', address: null, phone: null, email: null },
      deliverTo: '45 Example Street SW',
      deliveryWhen: '2026-12-16',
      deliveredBy: 'Swift Movers Ltd. · (403) 555-0101',
      lines: [],
      deliveryCharge: '79.00',
      payments: [],
      subtotal: '79.00',
      taxRatePct: '5',
      taxTotal: '3.95',
      total: '82.95',
      paid: '0.00',
      credited: '0.00',
      balance: '82.95',
      cancelled: false,
    });
    expect(invoice).toContain('Delivered by: Swift Movers Ltd. · (403) 555-0101');
    // Without a company the invoice is as before.
    expect(
      invoiceHtml(business, {
        ...({} as Parameters<typeof invoiceHtml>[1]),
        number: 201,
        date: '2026-12-08',
        servedBy: 'Ayesha K.',
        customer: { name: 'Sarah Thompson', address: null, phone: null, email: null },
        deliverTo: null,
        deliveryWhen: null,
        lines: [],
        deliveryCharge: '0.00',
        payments: [],
        subtotal: '0.00',
        taxRatePct: '5',
        taxTotal: '0.00',
        total: '0.00',
        paid: '0.00',
        credited: '0.00',
        balance: '0.00',
        cancelled: false,
      }),
    ).not.toContain('Delivered by');
    const note = deliveryNoteHtml(business, {
      label: 'DN-80',
      pickup: false,
      when: '2026-12-16',
      invoiceNumber: 200,
      customer: { name: 'Sarah Thompson', phone: null },
      address: '45 Example Street SW',
      instructions: null,
      items: [],
      balance: '82.95',
      deliveredBy: 'Swift Movers Ltd. · (403) 555-0101',
    });
    expect(note).toContain('Delivered by: Swift Movers Ltd. · (403) 555-0101');
  });
});

describe('A. "Delivered by" on the sale screen (owner request, 2026-12-09)', () => {
  let added = '';
  it('a Manager/Owner adds a delivery company: its id comes back; Activity log', async () => {
    const r = await post(owner, '/api/settings/delivery-people', {
      name: 'Prairie Freight Co.',
      phone: '(403) 555-0177',
      kind: 'COMPANY',
      email: 'dispatch@prairiefreight.example',
      address: '4410 61 Ave SE, Calgary AB',
      notes: 'Call the day before',
      defaultPay: null,
      isActive: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ saved: true, id: expect.any(String) });
    added = r.body.id;
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'DELIVERY_PERSON_ADDED', entityId: added },
    });
    expect(log.details).toMatchObject({ name: 'Prairie Freight Co.', kind: 'COMPANY' });
    // The sale screen's list has its phone and address.
    const people = (await get(ayesha, '/api/deliveries/people')).body as { id: string }[];
    expect(people.find((p) => p.id === added)).toMatchObject({
      name: 'Prairie Freight Co.',
      phone: '(403) 555-0177',
      address: '4410 61 Ave SE, Calgary AB',
    });
  });

  it('the same name twice is refused (any capitals); nothing is saved', async () => {
    const before = await t.prisma.deliveryPerson.count();
    const twin = await post(owner, '/api/settings/delivery-people', {
      name: '  prairie freight co. ',
      phone: null,
      kind: 'COMPANY',
      defaultPay: null,
      isActive: true,
    });
    expect(twin.status).toBe(409);
    expect(twin.body).toMatchObject({
      code: 'DELIVERY_PERSON_EXISTS',
      message: '"Prairie Freight Co." already exists in Delivery people.',
    });
    expect(await t.prisma.deliveryPerson.count()).toBe(before);
    // Renaming another one to that name is refused too; saving it unchanged is fine.
    const other = await t.prisma.deliveryPerson.findFirstOrThrow({
      where: { name: 'Swift Movers Ltd.' },
    });
    const put = (name: string) =>
      owner
        .put(`/api/settings/delivery-people/${other.id}`)
        .set(APP_HEADER)
        .send({
          name,
          phone: other.phone,
          kind: other.kind,
          defaultPay: other.defaultPay?.toFixed(2) ?? null,
          isActive: true,
        });
    expect((await put('Prairie Freight Co.')).status).toBe(409);
    expect((await put('Swift Movers Ltd.')).status).toBe(200);
  });

  it('a Cashier may pick a company but not add one (server refuses: SETTINGS_MANAGE)', async () => {
    const before = await t.prisma.deliveryPerson.count();
    const r = await post(ayesha, '/api/settings/delivery-people', {
      name: 'Sneaky Movers',
      phone: null,
      kind: 'COMPANY',
      defaultPay: null,
      isActive: true,
    });
    expect(r.status).toBe(403);
    expect(await t.prisma.deliveryPerson.count()).toBe(before);
  });

  it('a company chosen without a date still makes the delivery ("no date yet")', async () => {
    const r = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [
        { kind: 'ITEM', skuId: ids.milano, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
      ],
      billDiscount: null,
      deliveryCharge: '79',
      delivery: { date: null, deliveryPersonId: added },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const deliveries = await t.prisma.delivery.findMany({
      where: { invoiceId: r.body.id },
      include: { deliveryPerson: true, items: true },
    });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({ scheduledDate: null, status: 'SCHEDULED' });
    expect(deliveries[0]!.deliveryPerson?.name).toBe('Prairie Freight Co.');
    expect(deliveries[0]!.items).toHaveLength(1);
  });

  it('no company and no date: no delivery yet, as before', async () => {
    const r = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [
        { kind: 'ITEM', skuId: ids.oslo, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
      ],
      billDiscount: null,
      deliveryCharge: '0',
      delivery: null,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await t.prisma.delivery.count({ where: { invoiceId: r.body.id } })).toBe(0);
  });
});

describe('Delivery time window (owner, 2026-12-09)', () => {
  it('"To" before "From" is refused, and the whole sale is not saved (no invoice number used)', async () => {
    const invoices = await t.prisma.invoice.count();
    const r = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [
        { kind: 'ITEM', skuId: ids.milano, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
      ],
      billDiscount: null,
      deliveryCharge: '0',
      delivery: { date: '2026-12-20', windowStart: '14:00', windowEnd: '10:00' },
    });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({
      code: 'BAD_TIME_WINDOW',
      message: 'The "To" time must be later than the "From" time.',
    });
    expect(await t.prisma.invoice.count()).toBe(invoices);
  });

  it('10:00 to 14:00 is kept on the delivery', async () => {
    const r = await post(ayesha, '/api/sales', {
      customerId: ids.sarah,
      lines: [
        { kind: 'ITEM', skuId: ids.milano, quantity: 1, discount: null, fulfilment: 'DELIVERY' },
      ],
      billDiscount: null,
      deliveryCharge: '0',
      delivery: { date: '2026-12-20', windowStart: '10:00', windowEnd: '14:00' },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const d = await t.prisma.delivery.findFirstOrThrow({ where: { invoiceId: r.body.id } });
    expect(d).toMatchObject({ windowStart: '10:00', windowEnd: '14:00' });
    // Changing it later to a wrong order is refused too.
    const bad = await owner
      .put(`/api/deliveries/${d.id}`)
      .set(APP_HEADER)
      .send({ date: '2026-12-20', windowStart: '10:00', windowEnd: '09:00' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('BAD_TIME_WINDOW');
    expect((await t.prisma.delivery.findUniqueOrThrow({ where: { id: d.id } })).windowEnd).toBe(
      '14:00',
    );
  });
});
