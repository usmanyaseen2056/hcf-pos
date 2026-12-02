/** The products import: reading the untrusted file and checking every row (no database). */
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES } from '../../seed/base.js';
import { checkImport, didYouMean, type ImportContext } from './check.js';
import { cellText, inspectZip, parseCsv, readImportFile } from './read-file.js';
import { SAMPLE_ROWS } from './sample.js';
import {
  buildTemplate,
  EXAMPLE_ROWS,
  MAX_IMPORT_ROWS,
  PRODUCT_COLUMNS,
  type ProductColumnKey,
} from './template.js';

const TEMPLATE = new URL('../../../../../docs/templates/products-import.xlsx', import.meta.url);
const SAMPLE = new URL(
  '../../../../../docs/templates/sample-products-one-bad-row.xlsx',
  import.meta.url,
);

function context(overrides: Partial<ImportContext> = {}): ImportContext {
  return {
    categories: DEFAULT_CATEGORIES.map((c, i) => ({
      id: `cat-${i}`,
      name: c.name,
      isActive: true,
      usesDimensions: !c.sizeOptions,
      sizeOptions: c.sizeOptions ?? [],
      attributes: c.attributes.map((a) => ({
        name: a.name,
        type: a.type,
        options: a.options ?? [],
      })),
    })),
    suppliers: [{ id: 's1', name: 'ABC Furniture Supply' }],
    products: [],
    skuCodes: new Map(),
    canSetCost: true,
    ...overrides,
  };
}

const blank = Object.fromEntries(PRODUCT_COLUMNS.map((c) => [c.key, ''])) as Record<
  ProductColumnKey,
  string
>;
const row = (values: Partial<Record<ProductColumnKey, string>>) => ({ ...blank, ...values });
const side = (values: Partial<Record<ProductColumnKey, string>> = {}) =>
  row({
    product: 'Cleo Side Table',
    sellAs: 'Single',
    category: 'Side Tables',
    colour: 'Brass',
    price: '189',
    ...values,
  });
const sofa = (piece: string, values: Partial<Record<ProductColumnKey, string>> = {}) =>
  row({
    product: 'Tess Sofa Set',
    sellAs: 'Set',
    category: 'Sofas',
    colour: 'Grey',
    piece,
    price: '500',
    setPrice: '1200',
    ...values,
  });

async function check(rows: Record<ProductColumnKey, string>[], ctx = context()) {
  const file = await readImportFile('products.xlsx', await buildTemplate(['Sofas'], rows));
  return checkImport(file, ctx);
}

const messages = (r: Awaited<ReturnType<typeof check>>) =>
  r.report.problems.map((p) => `${p.row}: ${p.message}`);

describe('the template (docs/templates/products-import.xlsx)', () => {
  it('is accepted exactly as it is: 2 examples, 5 rows, 0 problems', async () => {
    const file = await readImportFile('products-import.xlsx', readFileSync(TEMPLATE));
    const { report, plan } = checkImport(file, context());
    expect(report.problems).toEqual([]);
    expect(report).toMatchObject({
      totalRows: 5,
      ready: 5,
      needFixing: 0,
      duplicates: 0,
      newProducts: 2,
    });
    expect(plan.map((p) => [p.name, p.sellAs, p.skus.length])).toEqual([
      ['Gold Pedestal Side Table', 'SINGLE', 2],
      ['Modern Sofa Set', 'SET', 3],
    ]);
    expect(plan[1]!.setSizes).toEqual([
      {
        name: 'Full set',
        price: '3599.99',
        components: [
          { piece: 'Sofa', quantity: 1 },
          { piece: 'Loveseat', quantity: 1 },
          { piece: 'Chair', quantity: 1 },
        ],
      },
    ]);
    expect(plan[0]!.attributes).toEqual({
      Shape: 'Round',
      'Tabletop material': 'Marble',
      'Base finish': 'Gold',
      'Diameter (in)': 18,
    });
  });

  it('is what the builder makes today (run "pnpm --filter @hcf/api templates" after changing columns)', async () => {
    const cells = async (bytes: Buffer) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(bytes as unknown as ArrayBuffer);
      return wb.worksheets.map((ws) => {
        const values: string[] = [];
        ws.eachRow((r) => values.push(r.values ? JSON.stringify(r.values) : ''));
        return [ws.name, values];
      });
    };
    const categories = DEFAULT_CATEGORIES.map((c) => c.name).sort();
    expect(await cells(readFileSync(TEMPLATE))).toEqual(
      await cells(await buildTemplate(categories)),
    );
    expect(await cells(readFileSync(SAMPLE))).toEqual(
      await cells(await buildTemplate(categories, SAMPLE_ROWS)),
    );
  });

  it('has an Instructions sheet, the Products sheet with the example rows, and a Set sizes sheet', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(readFileSync(TEMPLATE) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Instructions',
      'Products',
      'Lists',
      'Set sizes',
    ]);
    expect(wb.getWorksheet('Products')!.getRow(1).getCell(1).value).toBe('Product name');
    expect(wb.getWorksheet('Products')!.rowCount).toBeGreaterThanOrEqual(EXAMPLE_ROWS.length + 1);
  });

  it('the sample file has exactly one bad row, explained with its row number', async () => {
    const file = await readImportFile('sample.xlsx', readFileSync(SAMPLE));
    const { report } = checkImport(file, context());
    expect(report.problems).toEqual([
      {
        sheet: 'Products',
        row: 7,
        message: 'Category “Side Table” unknown — did you mean “Side Tables”?',
      },
    ]);
    expect(report).toMatchObject({ ready: 6, needFixing: 1 });
  });
});

describe('every bad row is listed with its row number and the reason', () => {
  it('mock-up problems: empty price, SKU already used, unknown category, cost above price', async () => {
    const r = await check(
      [
        side({ price: '' }),
        side({
          product: 'Nordic Bed',
          category: 'Beds',
          sku: 'NOR-BQ-OAK',
          dimensions: 'Queen',
        }),
        side({ product: 'Arlo Sofa', category: 'Sofa' }),
        side({ product: 'Pia Table', cost: '300', price: '250' }),
      ],
      context({ skuCodes: new Map([['NOR-BQ-OAK', 'Nordic Bed Queen · Oak']]) }),
    );
    expect(messages(r)).toEqual([
      '2: Selling price is empty',
      '3: SKU NOR-BQ-OAK already used (Nordic Bed Queen · Oak)',
      '4: Category “Sofa” unknown — did you mean “Sofas”?',
      '5: Cost is higher than selling price',
    ]);
    expect(r.report).toMatchObject({ totalRows: 4, ready: 0, needFixing: 4 });
  });

  it('checks amounts, quantities, Yes/No and details', async () => {
    const r = await check([
      side({ price: '12.345', stockShowroom: '1.5', lowStock: '-1' }),
      sofa('Sofa', { sellSeparately: 'maybe', qtyInSet: '0' }),
      side({ product: 'Odd', details: 'Shape: Hexagon; Colour: Red; nonsense' }),
      side({ product: 'Odd 2', sellAs: 'Both', price: 'abc' }),
    ]);
    expect(messages(r)).toEqual(
      expect.arrayContaining([
        '2: Selling price 12.345 has more than 2 decimals',
        '2: Opening stock Showroom "1.5" must be a whole number',
        '2: Low-stock alert "-1" must be a whole number',
        '3: Qty in set must be at least 1',
        '3: Sell piece separately "maybe" must be Yes or No',
        '4: Details: write "Name: value", separated by ";" (not "nonsense")',
        '4: Details: Shape must be one of: Rectangle, Round, Square, Oval (not "Hexagon")',
        expect.stringMatching(/^4: Details: "Colour" is not a detail of Side Tables/) as string,
        '5: Sell as "Both" must be Single or Set',
        '5: Selling price "abc" is not an amount',
      ]),
    );
  });

  it('Beds: the size column holds the size from the category’s list, not W × D × H', async () => {
    const bed = (product: string, dimensions: string) =>
      side({ product, category: 'Beds', dimensions });
    const r = await check([bed('Nova Bed', '60x80x14'), bed('Luna Bed', 'queen')]);
    expect(messages(r)).toEqual([
      '2: Size "60x80x14" must be one of: Single, Double, Queen, King/Master',
    ]);
    expect(r.plan[0]!.pieces[0]!.dimensions).toBe('Queen');
  });

  it('reads dimensions as width × depth × height in inches (owner testing B7)', async () => {
    const r = await check([
      side({ dimensions: '18 by 18' }),
      side({ product: 'Tidy Side Table', dimensions: '18x18x22' }),
    ]);
    expect(messages(r)).toEqual([
      '2: Dimensions "18 by 18" must be width × depth × height in inches, e.g. 88 × 35 × 31',
    ]);
    expect(r.plan[0]!.pieces[0]!.dimensions).toBe('18 × 18 × 22 in');
  });

  it('reads "Re-stock to": more than the low-stock alert, or empty (calculations §15.9)', async () => {
    const r = await check([
      side({ lowStock: '2', restockTo: '2' }),
      side({ product: 'Good Side Table', lowStock: '1', restockTo: '5' }),
      side({ product: 'Plain Side Table', lowStock: '1', restockTo: '' }),
    ]);
    expect(messages(r)).toEqual([
      '2: Re-stock to (2) must be more than the low-stock alert (2), or empty.',
    ]);
    expect(r.plan.map((p) => [p.name, p.skus[0]!.restockLevel])).toEqual([
      ['Good Side Table', 5],
      ['Plain Side Table', 0],
    ]);
  });

  it('a set is imported whole or not at all: one bad piece blocks its other rows', async () => {
    const r = await check([sofa('Sofa'), sofa('Loveseat', { price: '' }), sofa('Chair'), side()]);
    expect(messages(r)).toEqual([
      '2: Not imported: row 3 of the same product needs fixing',
      '3: Selling price is empty',
      '4: Not imported: row 3 of the same product needs fixing',
    ]);
    expect(r.plan.map((p) => p.name)).toEqual(['Cleo Side Table']);
    expect(r.report).toMatchObject({ ready: 1, needFixing: 3 });
  });

  it('every colour of a set needs every piece; the same colour and piece only once', async () => {
    const r = await check([
      sofa('Sofa'),
      sofa('Chair'),
      sofa('Sofa', { colour: 'Black' }),
      sofa('Chair', { colour: 'Grey' }),
    ]);
    expect(messages(r)).toEqual(
      expect.arrayContaining([
        '4: Colour Black is missing Chair (every colour needs every piece)',
        '5: Same colour and piece as row 3',
      ]),
    );
  });

  it('pieces of a set must agree between colours, and the set needs a price', async () => {
    const r = await check([
      sofa('Sofa', { qtyInSet: '1', setPrice: '' }),
      sofa('Sofa', { colour: 'Black', qtyInSet: '2', setPrice: '' }),
    ]);
    expect(messages(r)).toEqual(
      expect.arrayContaining([
        '3: Qty in set of Sofa differs between colours',
        '2: Set price is empty (or list the sizes on the "Set sizes" sheet)',
      ]),
    );
  });

  it('single items do not take set columns; product details must agree between rows', async () => {
    const r = await check([
      side({ piece: 'Top', qtyInSet: '2', setPrice: '10', supplier: 'A' }),
      side({ colour: 'Black', supplier: 'B' }),
    ]);
    expect(messages(r)).toEqual(
      expect.arrayContaining([
        '2: Piece is only for sets — leave it empty',
        '2: Qty in set is only for sets — leave it empty',
        '2: Set price is only for sets — leave it empty',
        '3: Supplier differs from row 2 of the same product',
      ]),
    );
  });

  it('the same SKU twice in the file, a bad SKU, and one product under two categories', async () => {
    const r = await check([
      side({ sku: 'ABC-1' }),
      side({ colour: 'Gold', sku: 'abc 1' }),
      side({ product: 'Zed', sku: '-x-' }),
      side({ product: 'Zed', category: 'Sofas', colour: 'Blue' }),
    ]);
    expect(messages(r)).toEqual(
      expect.arrayContaining([
        '3: SKU ABC-1 is also used on row 2',
        '4: SKU "-x-" may only use letters, digits and dashes (2–40)',
        '4: "Zed" appears with different categories — use one category per product',
      ]),
    );
  });

  it('purchase cost needs SEE_COST_PROFIT', async () => {
    const r = await check([side({ cost: '90' })], context({ canSetCost: false }));
    expect(messages(r)).toEqual([
      '2: Only people who may see purchase cost can import it — leave Purchase cost empty',
    ]);
  });
});

describe('items that already exist are skipped, never changed', () => {
  const existing = context({
    products: [
      {
        id: 'p1',
        name: 'Milano Sofa 3-Seater',
        categoryId: 'cat-0',
        sellAs: 'SINGLE',
        pieces: [{ id: 'pc1', name: 'Milano Sofa 3-Seater' }],
        variants: [{ id: 'v1', name: 'Grey' }],
        skus: [{ code: 'MIL-3-GRY', variantId: 'v1', pieceId: 'pc1' }],
      },
    ],
    skuCodes: new Map([['MIL-3-GRY', 'Milano Sofa 3-Seater · Grey']]),
  });
  const milano = (colour: string) =>
    row({
      product: 'milano sofa 3-seater',
      sellAs: 'Single',
      category: 'Sofas',
      colour,
      price: '999',
    });

  it('lists an existing item as a duplicate (not a problem); a new colour is added', async () => {
    const r = await check([milano('Grey'), milano('Blue')], existing);
    expect(r.report.problems).toEqual([]);
    expect(r.report.duplicateRows).toEqual([
      { row: 2, item: 'Milano Sofa 3-Seater · Grey', sku: 'MIL-3-GRY' },
    ]);
    expect(r.report).toMatchObject({ duplicates: 1, ready: 1, newColours: 1, newProducts: 0 });
    expect(r.plan[0]).toMatchObject({ existingId: 'p1', skus: [{ colour: 'Blue' }] });
  });

  it('refuses to turn an existing single item into a set', async () => {
    const r = await check(
      [
        row({
          product: 'Milano Sofa 3-Seater',
          sellAs: 'Set',
          category: 'Sofas',
          colour: 'Red',
          piece: 'Sofa',
          price: '1',
          setPrice: '1',
        }),
      ],
      existing,
    );
    expect(messages(r)).toEqual(
      expect.arrayContaining(['2: "Milano Sofa 3-Seater" already exists as a single item']),
    );
  });
});

describe('set sizes sheet', () => {
  async function withSizes(sizes: string[][], products: Record<ProductColumnKey, string>[]) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildTemplate(['Dining'], products)) as unknown as ArrayBuffer);
    const sheet = wb.getWorksheet('Set sizes')!;
    sizes.forEach((values) => sheet.addRow(values));
    const file = await readImportFile('x.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
    return checkImport(file, context());
  }
  const ria = (piece: string, price: string) =>
    row({
      product: 'Ria Dining',
      sellAs: 'Set',
      category: 'Dining',
      colour: 'Beige',
      piece,
      price,
    });

  it('one product in several set sizes (table + 4 chairs, table + 6 chairs)', async () => {
    const r = await withSizes(
      [
        ['Ria Dining', 'Table + 4 chairs', '1299.00', 'Dining table × 1, Dining chair × 4'],
        ['Ria Dining', 'Table + 6 chairs', '1499', 'Dining table x1, Dining chair x 6'],
      ],
      [ria('Dining table', '799'), ria('Dining chair', '149')],
    );
    expect(r.report.problems).toEqual([]);
    expect(r.plan[0]!.setSizes).toEqual([
      {
        name: 'Table + 4 chairs',
        price: '1299.00',
        components: [
          { piece: 'Dining table', quantity: 1 },
          { piece: 'Dining chair', quantity: 4 },
        ],
      },
      {
        name: 'Table + 6 chairs',
        price: '1499.00',
        components: [
          { piece: 'Dining table', quantity: 1 },
          { piece: 'Dining chair', quantity: 6 },
        ],
      },
    ]);
  });

  it('explains bad set size rows by their own row number', async () => {
    const r = await withSizes(
      [
        ['Ria Dining', 'Big', '', 'Dining bench × 2'],
        ['Nobody', 'X', '1', 'A × 1'],
      ],
      [ria('Dining table', '799'), ria('Dining chair', '149')],
    );
    expect(r.report.problems).toEqual(
      expect.arrayContaining([
        { sheet: 'Set sizes', row: 2, message: 'Set price is empty' },
        { sheet: 'Set sizes', row: 2, message: '"Dining bench" is not a piece of Ria Dining' },
        { sheet: 'Set sizes', row: 3, message: '"Nobody" is not a set on the "Products" sheet' },
      ]),
    );
    expect(r.plan).toEqual([]);
  });
});

describe('the file is untrusted', () => {
  it('refuses empty, too large, old .xls and unknown files', async () => {
    await expect(readImportFile('a.xlsx', Buffer.alloc(0))).rejects.toThrow(/empty/);
    await expect(readImportFile('a.xlsx', Buffer.alloc(5 * 1024 * 1024 + 1, 1))).rejects.toThrow(
      /5 MB/,
    );
    await expect(readImportFile('a.xls', Buffer.from('old excel'))).rejects.toThrow(/\.xls files/);
    await expect(readImportFile('a.pdf', Buffer.from('%PDF'))).rejects.toThrow(
      /template as \.xlsx/,
    );
  });

  it('refuses a zip that unpacks to far too much (zip bomb)', () => {
    expect(() =>
      inspectZip(zipOf([{ name: 'xl/big.bin', data: Buffer.alloc(70 * 1024 * 1024) }])),
    ).toThrow(/far too large/);
  });

  it('refuses XML with a DOCTYPE or ENTITY ("billion laughs")', () => {
    const xml = Buffer.from('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>');
    expect(() => inspectZip(zipOf([{ name: 'xl/workbook.xml', data: xml }]))).toThrow(/DOCTYPE/);
  });

  it('refuses a damaged zip and a file without the Products sheet', async () => {
    expect(() =>
      inspectZip(Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(40)])),
    ).toThrow(/damaged/);
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Sheet1').addRow(['x']);
    await expect(
      readImportFile('a.xlsx', Buffer.from(await wb.xlsx.writeBuffer())),
    ).rejects.toThrow(/no "Products" sheet/);
  });

  it('refuses a sheet without the required columns, and more than 5,000 rows', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Products').addRow(['Product name', 'Colour / finish']);
    await expect(
      readImportFile('a.xlsx', Buffer.from(await wb.xlsx.writeBuffer())),
    ).rejects.toThrow(/missing the columns "Sell as", "Category", "Selling price"/);
    const many = [PRODUCT_COLUMNS.map((c) => c.header).join(',')];
    for (let i = 0; i <= MAX_IMPORT_ROWS; i += 1) many.push(`P${i},Single,Sofas,,,Grey,,,,,,,9`);
    await expect(readImportFile('a.csv', Buffer.from(many.join('\n')))).rejects.toThrow(
      /At most 5,000 rows/,
    );
  });

  it('uses only the saved result of a formula, never runs it; strips control characters', () => {
    expect(cellText({ formula: 'A1*2', result: 498 })).toBe('498');
    expect(
      cellText({ formula: 'X()', result: { error: '#NAME?' } } as unknown as ExcelJS.CellValue),
    ).toBe('');
    expect(cellText({ richText: [{ text: 'Gr' }, { text: 'ey' }] })).toBe('Grey');
    expect(cellText({ text: 'Click', hyperlink: 'https://x' })).toBe('Click');
    expect(cellText(`Bad\u0000Name\u0007`)).toBe('BadName');
    expect(cellText('x'.repeat(900))).toHaveLength(500);
    expect(cellText(true)).toBe('Yes');
    expect(cellText(new Date('2026-11-27T10:00:00Z'))).toBe('2026-11-27');
  });

  it('reads CSV (the Products sheet saved as CSV), with quotes and a BOM', async () => {
    expect(parseCsv('a,"b,c","d ""e"""\r\n1,2,3')).toEqual([
      ['a', 'b,c', 'd "e"'],
      ['1', '2', '3'],
    ]);
    const header = PRODUCT_COLUMNS.map((c) => c.header).join(';');
    const csv = `\uFEFF${header}\nCleo Side Table;Single;Side Tables;;;Brass;;;;;;75;189;;1;1;;\n`;
    const file = await readImportFile('products.csv', Buffer.from(csv));
    const r = checkImport(file, context());
    expect(r.report.problems).toEqual([]);
    expect(r.plan[0]).toMatchObject({
      name: 'Cleo Side Table',
      skus: [{ price: '189.00', cost: '75.00' }],
    });
  });

  it('suggests close category names', () => {
    expect(didYouMean('Sofa', ['Sofas', 'Beds'])).toBe('Sofas');
    expect(didYouMean('Dinning', ['Dining'])).toBe('Dining');
    expect(didYouMean('Lamps', ['Sofas', 'Beds'])).toBeNull();
  });
});

/** A minimal zip (stored or deflated) for the safety tests. */
function zipOf(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const packed = deflateRawSync(f.data);
    const name = Buffer.from(f.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(f.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += 30 + name.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}
