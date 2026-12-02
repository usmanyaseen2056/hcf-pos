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
export const SET_SIZE_SHEET = 'Set sizes';
export const INSTRUCTIONS_SHEET = 'Instructions';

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
    key: 'sellAs',
    header: 'Sell as',
    required: true,
    width: 10,
    help: '"Single" for one item, "Set" for a set made of pieces.',
    example: 'Single',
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
    help: 'One colour or finish per row. A product in 2 colours has 2 rows (sets: 2 × its pieces).',
    example: 'White Marble / Gold',
  },
  {
    key: 'piece',
    header: 'Piece',
    required: false,
    width: 14,
    help: 'Sets only: Sofa, Loveseat, Chair, Dining table … Leave empty for single items.',
    example: 'Sofa',
  },
  {
    key: 'qtyInSet',
    header: 'Qty in set',
    required: false,
    width: 10,
    help: 'Sets only: how many of this piece are in the set (e.g. 4 chairs). Empty = 1.',
    example: '1',
  },
  {
    key: 'dimensions',
    header: 'Dimensions or size',
    required: false,
    width: 18,
    help: 'Optional: width × depth × height in inches, e.g. 88 × 35 × 31 (or 88x35x31). Beds: the size instead (Single, Double, Queen, King/Master).',
    example: '88 × 35 × 31',
  },
  {
    key: 'sellSeparately',
    header: 'Sell piece separately',
    required: false,
    width: 12,
    help: 'Sets only: "Yes" if this piece can also be sold on its own (empty = Yes).',
    example: 'Yes',
  },
  {
    key: 'sku',
    header: 'SKU',
    required: false,
    width: 16,
    help: 'Your code for this colour/piece. Leave empty and the app makes one (e.g. MOD-SOF-GRY).',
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
    help: 'Price per unit before GST. For a set piece: its price when sold on its own.',
    example: '249.00',
  },
  {
    key: 'setPrice',
    header: 'Set price',
    required: false,
    width: 11,
    help: 'Sets only: the price of the complete set, before GST (same on every row of the set).',
    example: '3599.99',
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

export const SET_SIZE_COLUMNS = [
  {
    key: 'product',
    header: 'Product name',
    required: true,
    width: 28,
    help: 'A set from the Products sheet.',
    example: 'Ria Dining Collection',
  },
  {
    key: 'size',
    header: 'Set size',
    required: true,
    width: 20,
    help: 'A name for this size.',
    example: 'Table + 4 chairs',
  },
  {
    key: 'setPrice',
    header: 'Set price',
    required: true,
    width: 11,
    help: 'Price of this set size, before GST.',
    example: '1299.00',
  },
  {
    key: 'pieces',
    header: 'Pieces',
    required: true,
    width: 40,
    help: 'Pieces and how many, separated by commas.',
    example: 'Dining table × 1, Dining chair × 4',
  },
] as const satisfies readonly Column[];

export type ProductColumnKey = (typeof PRODUCT_COLUMNS)[number]['key'];
export type SetSizeColumnKey = (typeof SET_SIZE_COLUMNS)[number]['key'];

/** The two examples (one single item in 2 finishes, one set with its 3 pieces in one colour). */
export const EXAMPLE_ROWS: Record<ProductColumnKey, string>[] = [
  {
    product: 'Gold Pedestal Side Table',
    sellAs: 'Single',
    category: 'Side Tables',
    supplier: 'ABC Furniture Supply',
    description: 'White marble top with gold pedestal base.',
    colour: 'White Marble / Gold',
    piece: '',
    qtyInSet: '',
    dimensions: '18 × 18 × 22',
    sellSeparately: '',
    sku: 'SIDE-WHT-GLD',
    cost: '95.00',
    price: '249.00',
    setPrice: '',
    stockShowroom: '1',
    stockWarehouse: '3',
    lowStock: '1',
    restockTo: '4',
    details: 'Shape: Round; Tabletop material: Marble; Base finish: Gold; Diameter (in): 18',
  },
  {
    product: 'Gold Pedestal Side Table',
    sellAs: 'Single',
    category: 'Side Tables',
    supplier: 'ABC Furniture Supply',
    description: '',
    colour: 'Black Marble / Gold',
    piece: '',
    qtyInSet: '',
    dimensions: '18 × 18 × 22',
    sellSeparately: '',
    sku: '',
    cost: '95.00',
    price: '249.00',
    setPrice: '',
    stockShowroom: '0',
    stockWarehouse: '2',
    lowStock: '1',
    restockTo: '4',
    details: '',
  },
  {
    product: 'Modern Sofa Set',
    sellAs: 'Set',
    category: 'Sofas',
    supplier: 'XYZ Sofa Imports',
    description: 'Three-piece sofa set.',
    colour: 'Grey',
    piece: 'Sofa',
    qtyInSet: '1',
    dimensions: '88 × 35 × 31',
    sellSeparately: 'Yes',
    sku: 'MOD-SOF-GRY',
    cost: '900.00',
    price: '1699.99',
    setPrice: '3599.99',
    stockShowroom: '1',
    stockWarehouse: '4',
    lowStock: '1',
    restockTo: '4',
    details: 'Seats: 3; Fabric: Linen',
  },
  {
    product: 'Modern Sofa Set',
    sellAs: 'Set',
    category: 'Sofas',
    supplier: 'XYZ Sofa Imports',
    description: '',
    colour: 'Grey',
    piece: 'Loveseat',
    qtyInSet: '1',
    dimensions: '72 × 35 × 31',
    sellSeparately: 'Yes',
    sku: 'MOD-LOV-GRY',
    cost: '650.00',
    price: '1299.99',
    setPrice: '3599.99',
    stockShowroom: '1',
    stockWarehouse: '4',
    lowStock: '1',
    restockTo: '4',
    details: '',
  },
  {
    product: 'Modern Sofa Set',
    sellAs: 'Set',
    category: 'Sofas',
    supplier: 'XYZ Sofa Imports',
    description: '',
    colour: 'Grey',
    piece: 'Chair',
    qtyInSet: '1',
    dimensions: '36 × 35 × 31',
    sellSeparately: 'Yes',
    sku: 'MOD-CHR-GRY',
    cost: '350.00',
    price: '799.99',
    setPrice: '3599.99',
    stockShowroom: '1',
    stockWarehouse: '4',
    lowStock: '1',
    restockTo: '4',
    details: '',
  },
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
    '1. One row for every colour/finish of every item. A side table in 2 finishes = 2 rows. A 3-piece sofa set in 2 colours = 6 rows (Sofa, Loveseat, Chair for each colour).',
  );
  line('2. All rows of the same product have the same Product name, Sell as and Category.');
  line(
    '3. Columns with a gold heading are required: Product name, Sell as, Category, Colour / finish, Selling price. Point at a heading to see a short help note.',
  );
  line('4. Prices are before GST. Write numbers only (249 or 249.00); no "$" is needed.');
  line(
    '5. Sets: give each piece its own price (its price when sold alone) and put the price of the complete set in "Set price".',
  );
  line(
    '6. A set sold in several sizes (e.g. table + 4 chairs, table + 6 chairs): leave "Set price" empty and list the sizes on the "Set sizes" sheet, e.g. "Ria Dining Collection | Table + 4 chairs | 1299.00 | Dining table × 1, Dining chair × 4".',
  );
  line(
    '7. Leave SKU empty and the app makes one. If you use your own codes, each must be different.',
  );
  line(
    '8. Replace the two examples (Gold Pedestal Side Table, Modern Sofa Set) with your own products, or delete them.',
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
    '• An item that already exists in the app (same product, colour and piece) is skipped: "already exists – price and stock NOT changed". Change prices and stock in the app instead.',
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
  list('sellAs', '"Single,Set"', true);
  list('sellSeparately', '"Yes,No"', true);
  if (categories.length) {
    // The list lives on a hidden sheet so long category lists are fine.
    const lists = wb.addWorksheet('Lists', { state: 'hidden' });
    categories.forEach((name, i) => (lists.getCell(i + 1, 1).value = name));
    list('category', `Lists!$A$1:$A$${categories.length}`, false);
  }

  // ── Set sizes ────────────────────────────────────────────────────────
  const sizes = wb.addWorksheet(SET_SIZE_SHEET);
  headerRow(sizes, SET_SIZE_COLUMNS);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
