/**
 * The sample file for the owner's test (docs/templates/sample-products-one-bad-row.xlsx):
 * new products that import, a set built from two of them (Bistro Dining Set, "Sets" sheet), ONE bad
 * row (category "Side Table" → did you mean "Side Tables"?), and one row that already exists in the
 * demo data (skipped: price and stock NOT changed).
 */
import { productRow as row, setRow } from './template.js';

export const SAMPLE_ROWS = [
  row({
    product: 'Verona Accent Chair',
    category: 'Sofas',
    supplier: '[Supplier A]',
    colour: 'Teal',
    cost: '180.00',
    price: '399.00',
    stockShowroom: '2',
    stockWarehouse: '3',
    lowStock: '1',
    restockTo: '4',
    details: 'Seats: 1; Fabric: Velvet',
  }),
  row({
    product: 'Verona Accent Chair',
    category: 'Sofas',
    supplier: '[Supplier A]',
    colour: 'Mustard',
    cost: '180.00',
    price: '399.00',
    stockShowroom: '1',
    stockWarehouse: '2',
    lowStock: '1',
    restockTo: '4',
  }),
  row({
    product: 'Luxe Platform Bed King',
    category: 'Beds',
    supplier: '[Supplier B]',
    colour: 'Walnut',
    cost: '820.00',
    price: '1499.00',
    stockShowroom: '1',
    stockWarehouse: '2',
    lowStock: '1',
    restockTo: '4',
    dimensions: 'King/Master',
  }),
  row({
    product: 'Bistro Table',
    category: 'Dining',
    supplier: '[Supplier C]',
    colour: 'Black',
    dimensions: '36 × 36 × 30',
    sku: 'BIS-TBL-BLK',
    cost: '190.00',
    price: '399.00',
    stockShowroom: '1',
    stockWarehouse: '2',
    lowStock: '1',
    restockTo: '4',
    details: 'Shape: Round; Seats: 2',
  }),
  row({
    product: 'Bistro Chair',
    category: 'Dining',
    supplier: '[Supplier C]',
    colour: 'Black',
    dimensions: '18 × 20 × 33',
    sku: 'BIS-CHR-BLK',
    cost: '70.00',
    price: '189.00',
    stockShowroom: '2',
    stockWarehouse: '4',
    lowStock: '2',
    restockTo: '5',
  }),
  // The bad row: a category that does not exist.
  row({
    product: 'Cleo Side Table',
    category: 'Side Table',
    supplier: '[Supplier C]',
    colour: 'Brass',
    cost: '75.00',
    price: '189.00',
    stockShowroom: '1',
    stockWarehouse: '1',
  }),
  // Already in the demo data: skipped, nothing changed.
  row({
    product: 'Milano Sofa 3-Seater',
    category: 'Sofas',
    colour: 'Grey',
    cost: '700.00',
    price: '1199.00',
    stockShowroom: '9',
    stockWarehouse: '9',
  }),
];

/** Bistro Dining Set = Bistro Table + 2 Bistro Chairs: 399.00 + 378.00 = 777.00 − 78.00 = 699.00. */
export const SAMPLE_SET_ROWS = [
  setRow({
    set: 'Bistro Dining Set',
    category: 'Dining',
    setDiscount: '78.00',
    piecesLeftOut: 'Yes',
  }),
  setRow({ set: 'Bistro Dining Set', colourVersion: 'Black', sku: 'BIS-TBL-BLK', quantity: '1' }),
  setRow({ set: 'Bistro Dining Set', colourVersion: 'Black', sku: 'BIS-CHR-BLK', quantity: '2' }),
];
