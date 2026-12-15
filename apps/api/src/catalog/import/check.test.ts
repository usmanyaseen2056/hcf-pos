/** The products import: reading the untrusted file and checking every row (no database). */
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES } from '../../seed/base.js';
import { checkImport, didYouMean, type ImportContext } from './check.js';
import { cellText, inspectZip, parseCsv, readImportFile } from './read-file.js';
import { SAMPLE_ROWS, SAMPLE_SET_ROWS } from './sample.js';
import {
  buildTemplate,
  EXAMPLE_ROWS,
  MAX_IMPORT_ROWS,
  PRODUCT_COLUMNS,
  type ProductColumnKey,
  setRow,
  type SetColumnKey,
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
    skus: new Map(),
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
    category: 'Side Tables',
    colour: 'Brass',
    price: '189',
    ...values,
  });

async function check(
  rows: Record<ProductColumnKey, string>[],
  ctx = context(),
  setRows: Record<SetColumnKey, string>[] = [],
) {
  const file = await readImportFile('products.xlsx', await buildTemplate(['Sofas'], rows, setRows));
  return checkImport(file, ctx);
}

const messages = (r: Awaited<ReturnType<typeof check>>) =>
  r.report.problems.map((p) => `${p.sheet === 'Sets' ? 'Sets ' : ''}${p.row}: ${p.message}`);

describe('the template (docs/templates/products-import.xlsx)', () => {
  it('is accepted exactly as it is: 5 item rows, 1 set built from 3 of them, 0 problems', async () => {
    const file = await readImportFile('products-import.xlsx', readFileSync(TEMPLATE));
    const { report, plan, sets } = checkImport(file, context());
    expect(report.problems).toEqual([]);
    expect(report).toMatchObject({
      needFixing: 0,
      duplicates: 0,
      newProducts: 4,
      newSets: 1,
    });
    expect(plan.map((p) => [p.name, p.skus.length])).toEqual([
      ['Gold Pedestal Side Table', 2],
      ['Modern Sofa', 1],
      ['Modern Loveseat', 1],
      ['Modern Chair', 1],
    ]);
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({
      name: 'Modern Sofa Set',
      categoryName: 'Sofas',
      setDiscount: { type: 'AMOUNT', value: '199.98' },
      allowPieceRemoval: true,
      versions: [{ name: 'Grey' }],
    });
    expect(sets[0]!.items.map((i) => i.quantity)).toEqual([1, 1, 1]);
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
      await cells(await buildTemplate(categories, SAMPLE_ROWS, SAMPLE_SET_ROWS)),
    );
  });

  it('has an Instructions sheet, the Products sheet with the example rows, and a Sets sheet', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(readFileSync(TEMPLATE) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Instructions', 'Products', 'Lists', 'Sets']);
    expect(wb.getWorksheet('Products')!.getRow(1).getCell(1).value).toBe('Product name');
    expect(wb.getWorksheet('Products')!.rowCount).toBeGreaterThanOrEqual(EXAMPLE_ROWS.length + 1);
    expect(wb.getWorksheet('Sets')!.getRow(1).getCell(1).value).toBe('Set name');
  });

  it('the sample file has exactly one bad row, explained with its row number', async () => {
    const file = await readImportFile('sample.xlsx', readFileSync(SAMPLE));
    const { report, sets } = checkImport(file, context());
    expect(report.problems).toEqual([
      {
        sheet: 'Products',
        row: 7,
        message: 'Category “Side Table” unknown — did you mean “Side Tables”?',
      },
    ]);
    // No shop data here, so Milano counts as new too (in the app it is skipped as existing).
    expect(report).toMatchObject({ needFixing: 1, newProducts: 5, newSets: 1 });
    expect(sets.map((x) => x.name)).toEqual(['Bistro Dining Set']);
  });

  it('refuses the old template with set columns on the Products sheet', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(readFileSync(TEMPLATE) as unknown as ArrayBuffer);
    wb.addWorksheet('Set sizes').addRow(['Product name', 'Set size']);
    await expect(
      readImportFile('old.xlsx', Buffer.from(await wb.xlsx.writeBuffer())),
    ).rejects.toThrow(/template/);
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

  it('checks amounts, quantities and details', async () => {
    const r = await check([
      side({ price: '12.345', stockShowroom: '1.5', lowStock: '-1' }),
      side({ product: 'Odd', details: 'Shape: Hexagon; Colour: Red; nonsense' }),
      side({ product: 'Odd 2', price: 'abc' }),
    ]);
    expect(messages(r)).toEqual(
      expect.arrayContaining([
        '2: Selling price 12.345 has more than 2 decimals',
        '2: Opening stock Showroom "1.5" must be a whole number',
        '2: Low-stock alert "-1" must be a whole number',
        '3: Details: write "Name: value", separated by ";" (not "nonsense")',
        '3: Details: Shape must be one of: Rectangle, Round, Square, Oval (not "Hexagon")',
        expect.stringMatching(/^3: Details: "Colour" is not a detail of Side Tables/) as string,
        '4: Selling price "abc" is not an amount',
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
    expect(r.plan[0]!.dimensions).toBe('Queen');
  });

  it('reads dimensions as width × depth × height in inches (owner testing B7)', async () => {
    const r = await check([
      side({ dimensions: '18 by 18' }),
      side({ product: 'Tidy Side Table', dimensions: '18x18x22' }),
    ]);
    expect(messages(r)).toEqual([
      '2: Dimensions "18 by 18" must be width × depth × height in inches, e.g. 88 × 35 × 31',
    ]);
    expect(r.plan[0]!.dimensions).toBe('18 × 18 × 22 in');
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

  it('product details must agree between rows of the same product', async () => {
    const r = await check([side({ supplier: 'A' }), side({ colour: 'Black', supplier: 'B' })]);
    expect(messages(r)).toEqual(
      expect.arrayContaining(['3: Supplier differs from row 2 of the same product']),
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
    row({ product: 'milano sofa 3-seater', category: 'Sofas', colour, price: '999' });

  it('lists an existing item as a duplicate (not a problem); a new colour is added', async () => {
    const r = await check([milano('Grey'), milano('Blue')], existing);
    expect(r.report.problems).toEqual([]);
    expect(r.report.duplicateRows).toEqual([
      { row: 2, item: 'Milano Sofa 3-Seater · Grey', sku: 'MIL-3-GRY' },
    ]);
    expect(r.report).toMatchObject({ duplicates: 1, ready: 1, newColours: 1, newProducts: 0 });
    expect(r.plan[0]).toMatchObject({ existingId: 'p1', skus: [{ colour: 'Blue' }] });
  });
});

describe('the "Sets" sheet: sets built from items by SKU (calculations §18)', () => {
  const shop = context({
    skus: new Map([
      [
        'NOR-BQ-OAK',
        {
          productId: 'bed',
          product: 'Nordic Bed Queen',
          colour: 'Oak',
          price: '1329.00',
          sellAs: 'SINGLE' as const,
          isActive: true,
        },
      ],
      [
        'ARI-DC-BEI',
        {
          productId: 'chair',
          product: 'Aria Dining Chair',
          colour: 'Beige',
          price: '76.60',
          sellAs: 'SINGLE' as const,
          isActive: true,
        },
      ],
      [
        'OLD-1',
        {
          productId: 'old',
          product: 'Old Stool',
          colour: 'Red',
          price: '10.00',
          sellAs: 'SINGLE' as const,
          isActive: false,
        },
      ],
    ]),
  });
  const head = (values: Partial<Record<SetColumnKey, string>> = {}) =>
    setRow({ set: 'Bed + 4 Chairs', category: 'Beds', setDiscount: '35.40', ...values });
  const piece = (
    sku: string,
    quantity: string,
    values: Partial<Record<SetColumnKey, string>> = {},
  ) => setRow({ set: 'Bed + 4 Chairs', colourVersion: 'Oak', sku, quantity, ...values });

  it('a bed + 4 chairs from items in the shop, with a piece discount and a set discount (§18.1)', async () => {
    const r = await check([], shop, [
      head(),
      piece('NOR-BQ-OAK', '1', { pieceDiscount: '5%' }),
      piece('ARI-DC-BEI', '4'),
    ]);
    expect(r.report.problems).toEqual([]);
    expect(r.sets).toEqual([
      expect.objectContaining({
        name: 'Bed + 4 Chairs',
        categoryName: 'Beds',
        setDiscount: { type: 'AMOUNT', value: '35.40' },
        allowPieceRemoval: true,
        items: [
          { key: 'bed', quantity: 1, discount: { type: 'PERCENT', value: '5.00' } },
          { key: 'chair', quantity: 4, discount: null },
        ],
        versions: [{ name: 'Oak', codes: { bed: 'NOR-BQ-OAK', chair: 'ARI-DC-BEI' } }],
      }),
    ]);
  });

  it('a set may use items typed on the "Products" sheet of the same file', async () => {
    const r = await check([side({ product: 'Pia Table', sku: 'PIA-1', price: '300' })], shop, [
      setRow({ set: 'Pia Set', category: 'Side Tables' }),
      setRow({ set: 'Pia Set', colourVersion: 'Brass', sku: 'PIA-1', quantity: '1' }),
      setRow({ set: 'Pia Set', colourVersion: 'Brass', sku: 'ARI-DC-BEI', quantity: '2' }),
    ]);
    expect(r.report.problems).toEqual([]);
    expect(r.sets[0]!.items.map((i) => i.key)).toEqual([
      expect.stringMatching(/^new:pia table\|/),
      'chair',
    ]);
  });

  it('every bad row is explained by its own row number; one bad row blocks its whole set', async () => {
    const r = await check([], shop, [
      head({ category: 'Bed', piecesLeftOut: 'maybe' }),
      piece('NOR-BQ-OAK', '0'),
      piece('NOPE-1', '1'),
      piece('OLD-1', '1', { setDiscount: '5' }),
      setRow({ set: 'Good Set', category: 'Beds' }),
      setRow({ set: 'Good Set', sku: 'NOR-BQ-OAK', quantity: '1' }),
    ]);
    expect(messages(r)).toEqual(
      expect.arrayContaining([
        'Sets 2: Category “Bed” unknown — did you mean “Beds”?',
        'Sets 2: Pieces may be left out "maybe" must be Yes or No',
        'Sets 3: Qty in set must be at least 1',
        'Sets 4: SKU NOPE-1 not found — not in the app and not typed on the "Products" sheet',
        'Sets 5: SKU OLD-1 (Old Stool) is not for sale any more',
        'Sets 5: Set discount belongs on the set row (the row with an empty SKU)',
      ]),
    );
    expect(r.sets.map((x) => x.name)).toEqual(['Good Set']);
  });

  it('a set needs a set row and pieces; discounts must leave a price', async () => {
    const r = await check([], shop, [
      piece('NOR-BQ-OAK', '1'),
      setRow({ set: 'Empty Set', category: 'Beds' }),
      setRow({ set: 'Too Much', category: 'Beds', setDiscount: '5000' }),
      setRow({ set: 'Too Much', sku: 'NOR-BQ-OAK', quantity: '1' }),
    ]);
    expect(messages(r)).toEqual(
      expect.arrayContaining([
        'Sets 2: "Bed + 4 Chairs" has no set row — add one row with the set name and Category and an empty SKU',
        'Sets 3: "Empty Set" has no pieces — add one row per piece with its SKU',
        expect.stringMatching(/^Sets 5: Colour version Oak: /) as string,
      ]),
    );
    expect(r.sets).toEqual([]);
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
    ).rejects.toThrow(/missing the columns "Category", "Selling price"/);
    const many = [PRODUCT_COLUMNS.map((c) => c.header).join(',')];
    for (let i = 0; i <= MAX_IMPORT_ROWS; i += 1) many.push(`P${i},Sofas,,,Grey,,,,9`);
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
    const csv = `\uFEFF${header}\nCleo Side Table;Side Tables;;;Brass;;;75;189;1;1;;;\n`;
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
