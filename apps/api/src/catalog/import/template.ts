/**
 * The products import template (docs/templates/products-import.xlsx). The columns here are the
 * ONLY definition: the template is built from them and the import reads exactly these columns.
 */
import ExcelJS from 'exceljs';

export interface Column {
  key: string;
  header: string;
  required: boolean;
  width: number;
  /** What to write (Instructions sheet). */
  help: string;
  example: string;
}

export const PRODUCT_SHEET = 'Products';
export const SET_SHEET = 'Sets';
export const INSTRUCTIONS_SHEET = 'Instructions';

/** Single items: one row per colour / finish. Sets are built from these on the "Sets" sheet. */
export const PRODUCT_COLUMNS = [
  {
    key: 'product',
    header: 'Product name',
    required: true,
    width: 28,
    help: 'The name staff will search for. Every row of the same product has the same name.',
    example: 'Gold Pedestal Side Table',
  },
  {
    key: 'category',
    header: 'Category',
    required: true,
    width: 16,
    help: 'Exactly as in Settings → Categories (pick from the list).',
    example: 'Side Tables',
  },
  {
    key: 'supplier',
    header: 'Supplier',
    required: false,
    width: 20,
    help: 'Who you buy it from. A new name is added to the suppliers list.',
    example: 'ABC Furniture Supply',
  },
  {
    key: 'description',
    header: 'Description',
    required: false,
    width: 30,
    help: 'Optional. Write it on the first row of the product only.',
    example: 'White marble top with gold pedestal base.',
  },
  {
    key: 'colour',
    header: 'Colour / finish',
    required: true,
    width: 20,
    help: 'One colour or finish per row. A product in 2 colours has 2 rows.',
    example: 'White Marble / Gold',
  },
  {
    key: 'dimensions',
    header: 'Dimensions or size',
    required: false,
    width: 18,
    help: 'Optional: width × depth × height in inches, e.g. 88 × 35 × 31 (or 88x35x31). Beds: the size instead (Single, Double, Queen, King/Master).',
    example: '18 × 18 × 22',
  },
  {
    key: 'sku',
    header: 'SKU',
    required: false,
    width: 16,
    help: 'Your code for this colour. Leave empty and the app makes one. A set on the "Sets" sheet needs the SKU of each of its pieces, so type one for items that go into a set.',
    example: 'SIDE-WHT-GLD',
  },
  {
    key: 'cost',
    header: 'Purchase cost',
    required: false,
    width: 12,
    help: 'What you pay per unit, before GST. Only the Owner sees it.',
    example: '95.00',
  },
  {
    key: 'price',
    header: 'Selling price',
    required: true,
    width: 12,
    help: 'Price per unit before GST.',
    example: '249.00',
  },
  {
    key: 'stockShowroom',
    header: 'Opening stock Showroom',
    required: false,
    width: 12,
    help: 'Units in the Showroom today. Empty = 0.',
    example: '1',
  },
  {
    key: 'stockWarehouse',
    header: 'Opening stock Warehouse',
    required: false,
    width: 12,
    help: 'Units in the Warehouse today. Empty = 0.',
    example: '3',
  },
  {
    key: 'lowStock',
    header: 'Low-stock alert',
    required: false,
    width: 10,
    help: 'Warn when this many or fewer are left. Empty = no warning.',
    example: '1',
  },
  {
    key: 'restockTo',
    header: 'Re-stock to',
    required: false,
    width: 10,
    help: 'When it runs low, the Re-stock list suggests ordering up to this many. More than the low-stock alert, or empty.',
    example: '4',
  },
  {
    key: 'details',
    header: 'Details',
    required: false,
    width: 40,
    help: 'The category\'s details as "Name: value", separated by ";". First row of the product only.',
    example: 'Shape: Round; Diameter (in): 18',
  },
] as const satisfies readonly Column[];

/**
 * Sets built from products (calculations.md §18): one SET ROW per set (SKU empty: category, set
 * discount …) and one PIECE ROW per piece (SKU, how many, piece discount). A set in two colours
 * repeats its piece rows with another "Colour version".
 */
export const SET_COLUMNS = [
  {
    key: 'set',
    header: 'Set name',
    required: true,
    width: 26,
    help: 'The same on the set row and on every piece row of the set.',
    example: 'Modern Sofa Set',
  },
  {
    key: 'category',
    header: 'Category',
    required: false,
    width: 14,
    help: 'Set row only (the row with an empty SKU).',
    example: 'Sofas',
  },
  {
    key: 'setDiscount',
    header: 'Set discount',
    required: false,
    width: 12,
    help: "Set row only: off the pieces' total, as an amount (199.98) or a percentage (5%). Empty = none.",
    example: '199.98',
  },
  {
    key: 'piecesLeftOut',
    header: 'Pieces may be left out',
    required: false,
    width: 12,
    help: 'Set row only: "Yes" (default) if a customer may buy the set without some pieces; "No" = sold complete only.',
    example: 'Yes',
  },
  {
    key: 'description',
    header: 'Description',
    required: false,
    width: 26,
    help: 'Set row only. Optional.',
    example: 'Three-piece sofa set.',
  },
  {
    key: 'colourVersion',
    header: 'Colour version',
    required: false,
    width: 14,
    help: 'Piece rows: the name of this colour of the set, e.g. Grey. Empty = the colour of the SKU.',
    example: 'Grey',
  },
  {
    key: 'sku',
    header: 'SKU',
    required: false,
    width: 16,
    help: 'Piece rows: the SKU of a product already in the app or on the "Products" sheet. Empty on the set row.',
    example: 'MOD-SOF-GRY',
  },
  {
    key: 'quantity',
    header: 'Qty in set',
    required: false,
    width: 10,
    help: 'Piece rows: how many of this piece are in the set (e.g. 4 chairs). Empty = 1.',
    example: '1',
  },
  {
    key: 'pieceDiscount',
    header: 'Piece discount',
    required: false,
    width: 12,
    help: 'Piece rows: off EACH unit of this piece, as an amount (20.00) or a percentage (10%). Empty = none.',
    example: '',
  },
  {
    key: 'details',
    header: 'Details',
    required: false,
    width: 30,
    help: 'Set row only: the category\'s details as "Name: value", separated by ";".',
    example: 'Seats: 3; Fabric: Linen',
  },
] as const satisfies readonly Column[];

export type ProductColumnKey = (typeof PRODUCT_COLUMNS)[number]['key'];
export type SetColumnKey = (typeof SET_COLUMNS)[number]['key'];

const productRow = (
  values: Partial<Record<ProductColumnKey, string>>,
): Record<ProductColumnKey, string> => ({
  ...(Object.fromEntries(PRODUCT_COLUMNS.map((c) => [c.key, ''])) as Record<
    ProductColumnKey,
    string
  >),
  ...values,
});
export const setRow = (
  values: Partial<Record<SetColumnKey, string>>,
): Record<SetColumnKey, string> => ({
  ...(Object.fromEntries(SET_COLUMNS.map((c) => [c.key, ''])) as Record<SetColumnKey, string>),
  ...values,
});
export { productRow };

/** The examples: a side table in 2 finishes, and the 3 pieces of a sofa set with the set. */
export const EXAMPLE_ROWS: Record<ProductColumnKey, string>[] = [
  productRow({
    product: 'Gold Pedestal Side Table',
    category: 'Side Tables',
    supplier: 'ABC Furniture Supply',
    description: 'White marble top with gold pedestal base.',
    colour: 'White Marble / Gold',
    dimensions: '18 × 18 × 22',
    sku: 'SIDE-WHT-GLD',
    cost: '95.00',
    price: '249.00',
    stockShowroom: '1',
    stockWarehouse: '3',
    lowStock: '1',
    restockTo: '4',
    details: 'Shape: Round; Tabletop material: Marble; Base finish: Gold; Diameter (in): 18',
  }),
  productRow({
    product: 'Gold Pedestal Side Table',
    category: 'Side Tables',
    supplier: 'ABC Furniture Supply',
    colour: 'Black Marble / Gold',
    dimensions: '18 × 18 × 22',
    cost: '95.00',
    price: '249.00',
    stockShowroom: '0',
    stockWarehouse: '2',
    lowStock: '1',
    restockTo: '4',
  }),
  ...(
    [
      ['Modern Sofa', 'MOD-SOF-GRY', '88 × 35 × 31', '900.00', '1699.99'],
      ['Modern Loveseat', 'MOD-LOV-GRY', '72 × 35 × 31', '650.00', '1299.99'],
      ['Modern Chair', 'MOD-CHR-GRY', '36 × 35 × 31', '350.00', '799.99'],
    ] as const
  ).map(([product, sku, dimensions, cost, price]) =>
    productRow({
      product,
      category: 'Sofas',
      supplier: 'XYZ Sofa Imports',
      colour: 'Grey',
      dimensions,
      sku,
      cost,
      price,
      stockShowroom: '1',
      stockWarehouse: '4',
      lowStock: '1',
      restockTo: '4',
    }),
  ),
];

export const EXAMPLE_SET_ROWS: Record<SetColumnKey, string>[] = [
  setRow({
    set: 'Modern Sofa Set',
    category: 'Sofas',
    setDiscount: '199.98',
    piecesLeftOut: 'Yes',
    description: 'Three-piece sofa set.',
    details: 'Seats: 3; Fabric: Linen',
  }),
  setRow({ set: 'Modern Sofa Set', colourVersion: 'Grey', sku: 'MOD-SOF-GRY', quantity: '1' }),
  setRow({ set: 'Modern Sofa Set', colourVersion: 'Grey', sku: 'MOD-LOV-GRY', quantity: '1' }),
  setRow({ set: 'Modern Sofa Set', colourVersion: 'Grey', sku: 'MOD-CHR-GRY', quantity: '1' }),
];

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

const BLACK = 'FF0F0F0F';
const GOLD = 'FFC9A55C';
const CREAM = 'FFFAF7F0';

function headerRow(sheet: ExcelJS.Worksheet, columns: readonly Column[]) {
  sheet.columns = columns.map((c) => ({ key: c.key, width: c.width }));
  const row = sheet.getRow(1);
  columns.forEach((c, i) => {
    const cell = row.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: c.required ? GOLD : 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLACK } };
    cell.alignment = { wrapText: true, vertical: 'middle' };
    cell.note = `${c.required ? 'Required. ' : ''}${c.help}`;
  });
  row.height = 32;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

/**
 * Build the template. `categories` fills the Category pick-list (the shop's current categories);
 * typing another name is allowed by Excel but the import will then explain the problem.
 */
export async function buildTemplate(
  categories: readonly string[],
  rows: readonly Record<ProductColumnKey, string>[] = EXAMPLE_ROWS,
  setRows: readonly Record<SetColumnKey, string>[] = EXAMPLE_SET_ROWS,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Home Comfort POS';
  wb.created = new Date('2026-11-27T00:00:00Z');
  wb.modified = wb.created;

  // ── Instructions ─────────────────────────────────────────────────────
  const info = wb.addWorksheet(INSTRUCTIONS_SHEET, { properties: { tabColor: { argb: GOLD } } });
  info.columns = [{ width: 26 }, { width: 11 }, { width: 70 }, { width: 34 }];
  const line = (text: string, bold = false, size = 11) => {
    const row = info.addRow([text]);
    row.getCell(1).font = { bold, size };
    info.mergeCells(row.number, 1, row.number, 4);
    row.getCell(1).alignment = { wrapText: true, vertical: 'top' };
    if (text.length > 110) row.height = 15 * Math.ceil(text.length / 110);
  };
  line('Home Comfort Furniture — products import', true, 16);
  line(
    'Fill in the "Products" sheet, save the file, and import it in the app: Inventory → Import from Excel.',
  );
  line('');
  line('How to fill it in', true, 13);
  line(
    '1. "Products": one row for every colour/finish of every single item. A side table in 2 finishes = 2 rows.',
  );
  line('2. All rows of the same product have the same Product name and Category.');
  line(
    '3. Columns with a gold heading are required: Product name, Category, Colour / finish, Selling price. Point at a heading to see a short help note.',
  );
  line('4. Prices are before GST. Write numbers only (249 or 249.00); no "$" is needed.');
  line(
    '5. "Sets": a set is made of products that are on the "Products" sheet or already in the app. Write ONE set row (Set name, Category, Set discount; SKU empty), then ONE row per piece: Set name, Colour version, the piece\'s SKU, how many, and a piece discount if any.',
  );
  line(
    '6. A set in 2 colours: repeat its piece rows with the other Colour version and the SKUs of that colour. Set price = the pieces after their own discounts − the set discount.',
  );
  line(
    '7. Leave SKU empty on "Products" and the app makes one — but a piece used on "Sets" needs its SKU typed. Each SKU must be different.',
  );
  line(
    '8. Replace the examples (Gold Pedestal Side Table, the Modern pieces and the Modern Sofa Set) with your own products, or delete them.',
  );
  line(
    `9. At most ${MAX_IMPORT_ROWS.toLocaleString('en-CA')} rows and 5 MB per file. Keep the sheet names and the first row as they are.`,
  );
  line('');
  line('What the app does', true, 13);
  line(
    '• Before importing, it checks every row and lists each problem with its row number. Nothing is imported until the file is clean — or until the Owner chooses "Import the good rows only".',
  );
  line(
    '• An item that already exists in the app (same product and colour), or a set that already exists, is skipped: "already exists – price and stock NOT changed". Change prices and stock in the app instead.',
  );
  line('• The import is written in the Activity log (who, when, how many rows).');
  line('');
  line('Columns of the "Products" sheet', true, 13);
  const head = info.addRow(['Column', 'Required', 'What to write', 'Example']);
  head.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLACK } };
  });
  for (const c of PRODUCT_COLUMNS) {
    const row = info.addRow([c.header, c.required ? 'Yes' : '', c.help, c.example]);
    row.eachCell((cell) => (cell.alignment = { wrapText: true, vertical: 'top' }));
  }
  line('');
  line('Columns of the "Sets" sheet', true, 13);
  for (const c of SET_COLUMNS) {
    const row = info.addRow([c.header, c.required ? 'Yes' : '', c.help, c.example]);
    row.eachCell((cell) => (cell.alignment = { wrapText: true, vertical: 'top' }));
  }
  line('');
  line('Categories you can use', true, 13);
  line(categories.join(', ') || 'Add categories first in Settings → Categories.');

  // ── Products ─────────────────────────────────────────────────────────
  const products = wb.addWorksheet(PRODUCT_SHEET);
  headerRow(products, PRODUCT_COLUMNS);
  for (const example of rows) {
    const row = products.addRow(PRODUCT_COLUMNS.map((c) => example[c.key]));
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: CREAM } };
    });
  }
  const col = (key: ProductColumnKey) => PRODUCT_COLUMNS.findIndex((c) => c.key === key) + 1;
  const list = (key: ProductColumnKey, values: string, error: boolean) => {
    for (let r = 2; r <= MAX_IMPORT_ROWS + 1; r += 1) {
      products.getCell(r, col(key)).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [values],
        showErrorMessage: error,
        errorStyle: error ? 'stop' : 'warning',
      };
    }
  };
  if (categories.length) {
    // The list lives on a hidden sheet so long category lists are fine.
    const lists = wb.addWorksheet('Lists', { state: 'hidden' });
    categories.forEach((name, i) => (lists.getCell(i + 1, 1).value = name));
    list('category', `Lists!$A$1:$A$${categories.length}`, false);
  }

  // ── Sets ─────────────────────────────────────────────────────────────
  const sets = wb.addWorksheet(SET_SHEET);
  headerRow(sets, SET_COLUMNS);
  for (const example of setRows) {
    const row = sets.addRow(SET_COLUMNS.map((c) => example[c.key]));
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: CREAM } };
    });
    if (!example.sku) row.font = { bold: true };
  }
  const setCol = SET_COLUMNS.findIndex((c) => c.key === 'piecesLeftOut') + 1;
  for (let r = 2; r <= MAX_IMPORT_ROWS + 1; r += 1) {
    sets.getCell(r, setCol).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"Yes,No"'],
      showErrorMessage: true,
      errorStyle: 'stop',
    };
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}
