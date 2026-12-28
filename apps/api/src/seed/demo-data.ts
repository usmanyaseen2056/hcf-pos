/**
 * Sample data for local testing, taken from the approved screen mock-ups (docs/screens).
 * Values in [square brackets] are placeholders for real details the Owner fills in later.
 * Costs not shown on any screen are marked "sample" below.
 */
import { DEFAULT_TERMS_TEXT } from '@hcf/core';
import type { PermissionCode } from './base.js';

export const DEMO_COUNTER_STARTS = {
  INVOICE: 184,
  ESTIMATE: 17,
  QUOTATION: 41,
  CREDIT_NOTE: 12,
  RECEIPT: 312,
  DELIVERY_NOTE: 71,
  PURCHASE_ORDER: 31,
} as const;

export const DEMO_BUSINESS = {
  businessName: 'Home Comfort Furniture',
  addressLine: '4504 1 St SE',
  city: 'Calgary',
  province: 'AB',
  // Confirmed by the client (2026-12-28).
  postalCode: 'T2G 2L3',
  phone: '403-481-1717',
  email: 'info@homecomfortfurniture.ca',
  website: 'www.homecomfortfurniture.ca',
  gstNumber: '721806610',
  returnPolicyText: DEFAULT_TERMS_TEXT,
  thankYouText: 'Thank you for shopping at Home Comfort Furniture.',
};

export const DEMO_WORKSTATIONS = ['PC-1', 'PC-2', 'PC-3'];

export interface DemoUser {
  username: string;
  fullName: string;
  role: 'Owner' | 'Manager' | 'Cashier';
  /** Test password — printed in README. Local testing only. */
  password: string;
  pin?: string;
  discountLimitPct: string;
  canAccessRemote?: boolean;
  /** Extra permissions on top of the role template (Settings mock-up). */
  grants?: PermissionCode[];
}

export const DEMO_USERS: DemoUser[] = [
  {
    username: 'owner',
    fullName: 'Owner',
    role: 'Owner',
    password: 'owner123',
    pin: '1234',
    discountLimitPct: '100',
    canAccessRemote: true,
  },
  {
    username: 'maria',
    fullName: 'Maria S.',
    role: 'Manager',
    password: 'maria123',
    pin: '2468',
    discountLimitPct: '100',
    grants: ['APPROVE_DISCOUNT', 'RETURNS', 'STOCK_MANAGE', 'PURCHASING'],
  },
  {
    username: 'ayesha',
    fullName: 'Ayesha K.',
    role: 'Cashier',
    password: 'ayesha123',
    discountLimitPct: '10',
    grants: ['EXPENSE_ADD'],
  },
  {
    username: 'bilal',
    fullName: 'Bilal R.',
    role: 'Cashier',
    password: 'bilal123',
    discountLimitPct: '10',
  },
];

export const DEMO_DELIVERY_PEOPLE = [
  { name: 'Ali R.', kind: 'IN_HOUSE', defaultPay: '60.00' },
  { name: '[Delivery company]', kind: 'COMPANY', defaultPay: '95.00' },
] as const;

/** Sample finance companies (Settings → Finance companies, client 2026-12-11). */
export const DEMO_FINANCE_COMPANIES = [
  { name: 'Prairie Finance (sample)', phone: '(403) 555-0300' },
  { name: 'Northern Credit (sample)', phone: '(403) 555-0301' },
];

/** The client's logo (copied from ../brand): SVG for screens, PNG for printed documents. */
export const DEMO_LOGO = {
  screen: 'home-comfort-furniture-logo.svg',
  print: 'home-comfort-furniture-logo-1000.png',
};

export const DEMO_SUPPLIERS = [
  { name: '[Supplier A]', notes: 'Sofas, recliners' },
  { name: '[Supplier B]', notes: 'Beds, mattresses, dining' },
  { name: '[Supplier C]', notes: 'Tables, chairs' },
];

/** Stock of one SKU: sellable on hand per location, and damaged (not for sale). */
export interface DemoStock {
  showroom: number;
  warehouse: number;
  /**
   * Damaged units among the Showroom units (DamagedStock mock-up), waiting for the Owner's
   * decision. They are not for sale: Aria has 2 in the Showroom, 1 damaged → 1 available.
   */
  damagedShowroom?: { quantity: number; source: string; note: string };
}

export interface DemoSku {
  code: string;
  variant: string;
  piece: string;
  price: string;
  cost: string;
  lowStockLevel: number;
  /** "Re-stock to"; not set = 0. */
  restockLevel?: number;
  stock: DemoStock;
}

/** A single item (sets are DemoSet, built from these). */
export interface DemoProduct {
  name: string;
  category: string;
  supplier: string;
  description?: string;
  sellAs: 'SINGLE';
  attributes?: Record<string, string | number>;
  pieces: { name: string; dimensions?: string }[];
  skus: DemoSku[];
}

/** A set built from single items (calculations.md §18), in one or more colour versions. */
export interface DemoSet {
  name: string;
  category: string;
  description?: string;
  attributes?: Record<string, string | number>;
  allowPieceRemoval: boolean;
  pieceRemovalRule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES';
  setDiscount: { type: 'PERCENT' | 'AMOUNT'; value: string } | null;
  /** The items by product name, how many, and a piece discount. */
  items: {
    product: string;
    quantity: number;
    discount?: { type: 'PERCENT' | 'AMOUNT'; value: string };
  }[];
  /** Colour versions: name and the SKU code of each item (by product name). */
  versions: { name: string; skus: Record<string, string> }[];
}

/** The Modern Sofa Set's pieces are items of their own: Sofa, Loveseat and Chair in 3 colours. */
const modernPieces = [
  {
    name: 'Modern Sofa',
    code: 'SOF',
    price: '1699.99',
    cost: '900.00',
    dimensions: '88 × 35 × 31 in',
  },
  {
    name: 'Modern Loveseat',
    code: 'LOV',
    price: '1299.99',
    cost: '650.00',
    dimensions: '72 × 35 × 31 in',
  },
  {
    name: 'Modern Chair',
    code: 'CHR',
    price: '799.99',
    cost: '350.00',
    dimensions: '36 × 35 × 31 in',
  },
];

/** Opening stock per colour, same for each piece (AddProductSet mock-up), except the sold-out Beige chair. */
const modernSofaColours = [
  { variant: 'Black', code: 'BLK', stock: { showroom: 0, warehouse: 2 } },
  { variant: 'Grey', code: 'GRY', stock: { showroom: 1, warehouse: 4 } },
  { variant: 'Beige', code: 'BGE', stock: { showroom: 1, warehouse: 2 } },
];

export const DEMO_PRODUCTS: DemoProduct[] = [
  ...modernPieces.map((p): DemoProduct => ({
    name: p.name,
    category: 'Sofas',
    supplier: '[Supplier A]',
    sellAs: 'SINGLE',
    pieces: [{ name: p.name, dimensions: p.dimensions }],
    skus: modernSofaColours.map((colour) => ({
      code: `MOD-${p.code}-${colour.code}`,
      variant: colour.variant,
      piece: p.name,
      price: p.price,
      cost: p.cost,
      lowStockLevel: 1,
      restockLevel: 4,
      // The Beige chair is sold out, so the Beige set shows on the Re-stock list as blocked.
      stock:
        colour.variant === 'Beige' && p.code === 'CHR'
          ? { showroom: 0, warehouse: 0 }
          : colour.stock,
    })),
  })),
  {
    name: 'Ria Dining Table',
    category: 'Dining',
    supplier: '[Supplier B]',
    description: 'Sintered stone dining table.',
    sellAs: 'SINGLE',
    attributes: { Shape: 'Rectangle', 'Tabletop material': 'Sintered stone' },
    pieces: [{ name: 'Ria Dining Table', dimensions: '71 × 35 × 30 in' }],
    skus: [
      {
        code: 'RIA-TBL-BGE',
        variant: 'Beige',
        piece: 'Ria Dining Table',
        price: '799.00',
        cost: '560.00',
        lowStockLevel: 1,
        restockLevel: 3,
        stock: { showroom: 1, warehouse: 2 },
      },
      {
        code: 'RIA-TBL-GRY',
        variant: 'Grey',
        piece: 'Ria Dining Table',
        price: '799.00',
        cost: '560.00',
        lowStockLevel: 1,
        restockLevel: 3,
        stock: { showroom: 0, warehouse: 1 },
      },
    ],
  },
  {
    name: 'Ria Dining Chair',
    category: 'Dining',
    supplier: '[Supplier B]',
    description: 'Upholstered dining chair.',
    sellAs: 'SINGLE',
    pieces: [{ name: 'Ria Dining Chair', dimensions: '19 × 22 × 34 in' }],
    skus: [
      {
        code: 'RIA-CHR-BGE',
        variant: 'Beige',
        piece: 'Ria Dining Chair',
        price: '149.00',
        cost: '62.50',
        lowStockLevel: 4,
        restockLevel: 12,
        stock: { showroom: 6, warehouse: 10 },
      },
      {
        code: 'RIA-CHR-GRY',
        variant: 'Grey',
        piece: 'Ria Dining Chair',
        price: '149.00',
        cost: '62.50',
        lowStockLevel: 4,
        restockLevel: 12,
        stock: { showroom: 4, warehouse: 4 },
      },
    ],
  },
  // docs/scenarios.md (A5, A6): the Test Bistro Set's pieces, Walnut, all in the Showroom.
  {
    name: 'Test Bistro Chair',
    category: 'Dining',
    supplier: '[Supplier B]',
    sellAs: 'SINGLE',
    pieces: [{ name: 'Test Bistro Chair' }],
    skus: [
      {
        code: 'TST-CHR-WLN',
        variant: 'Walnut',
        piece: 'Test Bistro Chair',
        price: '129.00',
        cost: '60.00',
        lowStockLevel: 0,
        stock: { showroom: 4, warehouse: 0 },
      },
    ],
  },
  {
    name: 'Test Bistro Small Table',
    category: 'Dining',
    supplier: '[Supplier B]',
    sellAs: 'SINGLE',
    pieces: [{ name: 'Test Bistro Small Table' }],
    skus: [
      {
        code: 'TST-TBL-WLN',
        variant: 'Walnut',
        piece: 'Test Bistro Small Table',
        price: '349.00',
        cost: '150.00',
        lowStockLevel: 0,
        stock: { showroom: 1, warehouse: 0 },
      },
    ],
  },
  {
    name: 'Milano Sofa 3-Seater',
    category: 'Sofas',
    supplier: '[Supplier A]',
    sellAs: 'SINGLE',
    attributes: { Seats: 3 },
    pieces: [{ name: 'Milano Sofa 3-Seater' }],
    skus: [
      {
        code: 'MIL-3-GRY',
        variant: 'Grey',
        piece: 'Milano Sofa 3-Seater',
        price: '1299.00',
        cost: '720.00',
        lowStockLevel: 1,
        restockLevel: 4,
        stock: { showroom: 2, warehouse: 3 },
      },
      {
        code: 'MIL-3-CHR',
        variant: 'Charcoal',
        piece: 'Milano Sofa 3-Seater',
        price: '1299.00',
        cost: '720.00',
        lowStockLevel: 1,
        restockLevel: 4,
        stock: { showroom: 0, warehouse: 1 },
      },
      // Same price as the other colours (owner, 2026-11-28; the quotation mock-up's 1,349.00 was a sample).
      {
        code: 'MIL-3-BEI',
        variant: 'Beige',
        piece: 'Milano Sofa 3-Seater',
        price: '1299.00',
        cost: '720.00',
        lowStockLevel: 1,
        restockLevel: 4,
        stock: { showroom: 0, warehouse: 2 },
      },
    ],
  },
  {
    name: 'Oslo Coffee Table',
    category: 'Coffee Tables',
    supplier: '[Supplier C]',
    sellAs: 'SINGLE',
    attributes: { Shape: 'Rectangle' },
    pieces: [{ name: 'Oslo Coffee Table' }],
    skus: [
      {
        code: 'OSL-CT-WAL',
        variant: 'Walnut',
        piece: 'Oslo Coffee Table',
        price: '349.00',
        cost: '190.00',
        lowStockLevel: 2,
        restockLevel: 5,
        stock: { showroom: 1, warehouse: 1 },
      },
      // Oak price from vector 8.1; cost is a sample.
      {
        code: 'OSL-CT-OAK',
        variant: 'Oak',
        piece: 'Oslo Coffee Table',
        price: '379.00',
        cost: '210.00',
        lowStockLevel: 1,
        restockLevel: 4,
        stock: { showroom: 1, warehouse: 2 },
      },
    ],
  },
  {
    name: 'Aria Dining Chair',
    category: 'Dining',
    supplier: '[Supplier C]',
    sellAs: 'SINGLE',
    pieces: [{ name: 'Aria Dining Chair' }],
    skus: [
      {
        code: 'ARI-DC-BEI',
        variant: 'Beige',
        piece: 'Aria Dining Chair',
        price: '149.00',
        cost: '82.00',
        lowStockLevel: 3,
        restockLevel: 8,
        // Sale screen mock-up: "2 available" (1 more in the Warehouse; the damaged one is not for sale).
        stock: {
          showroom: 2,
          warehouse: 1,
          damagedShowroom: { quantity: 1, source: 'Customer return', note: 'Scratch on seat' },
        },
      },
    ],
  },
  {
    name: 'Nordic Bed Queen',
    category: 'Beds',
    supplier: '[Supplier B]',
    sellAs: 'SINGLE',
    pieces: [{ name: 'Nordic Bed Queen', dimensions: 'Queen' }],
    skus: [
      {
        code: 'NOR-BQ-OAK',
        variant: 'Oak',
        piece: 'Nordic Bed Queen',
        price: '1099.00',
        cost: '640.00',
        lowStockLevel: 1,
        stock: { showroom: 1, warehouse: 5 },
      },
    ],
  },
  {
    name: 'Luna Recliner',
    category: 'Recliners',
    supplier: '[Supplier A]',
    sellAs: 'SINGLE',
    pieces: [{ name: 'Luna Recliner' }],
    skus: [
      {
        code: 'LUN-RC-BRN',
        variant: 'Brown',
        piece: 'Luna Recliner',
        price: '899.00',
        cost: '510.00',
        lowStockLevel: 1,
        stock: {
          showroom: 1,
          warehouse: 2,
          damagedShowroom: { quantity: 1, source: 'Showroom', note: 'Mechanism stuck' },
        },
      },
    ],
  },
  // 80 mm receipt mock-up: 2 × Aria Dining Chair + Accent Cushion Set = 343.99 (vector 3.2).
  {
    name: 'Accent Cushion Set',
    category: 'Accessories',
    supplier: '[Supplier C]',
    sellAs: 'SINGLE',
    pieces: [{ name: 'Accent Cushion Set' }],
    skus: [
      {
        code: 'ACC-CS-GLD',
        variant: 'Gold',
        piece: 'Accent Cushion Set',
        price: '45.99',
        cost: '18.00',
        lowStockLevel: 2,
        restockLevel: 10,
        stock: { showroom: 6, warehouse: 6 },
      },
    ],
  },
];

export const DEMO_CUSTOMERS = [
  {
    firstName: 'Sarah',
    lastName: 'Thompson',
    phone: '(403) 555-0142',
    email: 'sarah.t@example.com',
    address: {
      line1: '45 Example Street SW',
      city: 'Calgary',
      province: 'AB',
      postalCode: 'T2X 0A1',
    },
    type: 'REGULAR',
    since: '2026-08-14',
  },
  {
    firstName: 'Priya',
    lastName: 'Sharma',
    phone: '(403) 555-0177',
    type: 'CREDIT',
    creditLimit: '2000.00',
  },
  {
    firstName: 'Daniel',
    lastName: 'Okafor',
    phone: '(587) 555-0119',
    type: 'REGULAR',
    address: {
      line1: '120 Sample Avenue NE',
      city: 'Calgary',
      province: 'AB',
      postalCode: 'T2E 0B2',
    },
  },
  { firstName: 'Mark', lastName: 'Lee', phone: '(403) 555-0190', type: 'REGULAR' },
  // An old walk-in record (client 2026-12-11: no walk-ins any more; kept hidden, as in old data).
  { firstName: 'Walk-in customer', lastName: null, phone: null, type: 'WALK_IN' },
] as const;

const modernVersion = (colour: string, code: string) => ({
  name: colour,
  skus: Object.fromEntries(modernPieces.map((p) => [p.name, `MOD-${p.code}-${code}`])),
});
const riaVersion = (colour: string, code: string) => ({
  name: colour,
  skus: { 'Ria Dining Table': `RIA-TBL-${code}`, 'Ria Dining Chair': `RIA-CHR-${code}` },
});

/**
 * The sample sets, built from the items above (owner, 2026-12-07). Set prices as before:
 * Modern Sofa Set 3,799.97 − 199.98 = 3,599.99 (5.1); Ria 799 + 4 × 149 = 1,395.00 − 96.00 =
 * 1,299.00 and 799 + 6 × 149 = 1,693.00 − 194.00 = 1,499.00; Test Bistro Set 865.00 − 66.00 = 799.00
 * (6.4). Modern Sofa Set and Test Bistro Set keep the set discount when pieces are left out (vectors
 * 5.2–5.6, scenario A5); Ria uses the default: pieces keep their own discount, the set discount goes.
 */
export const DEMO_SETS: DemoSet[] = [
  {
    name: 'Modern Sofa Set',
    category: 'Sofas',
    description: 'Three-piece sofa set.',
    allowPieceRemoval: true,
    pieceRemovalRule: 'KEEP_SET_DISCOUNT',
    setDiscount: { type: 'AMOUNT', value: '199.98' },
    items: modernPieces.map((p) => ({ product: p.name, quantity: 1 })),
    versions: [
      modernVersion('Black', 'BLK'),
      modernVersion('Grey', 'GRY'),
      modernVersion('Beige', 'BGE'),
    ],
  },
  {
    name: 'Ria Dining Collection',
    category: 'Dining',
    description: 'Sintered stone dining table and 4 upholstered chairs.',
    attributes: { Shape: 'Rectangle', 'Tabletop material': 'Sintered stone' },
    allowPieceRemoval: true,
    pieceRemovalRule: 'INDIVIDUAL_PRICES',
    setDiscount: { type: 'AMOUNT', value: '96.00' },
    items: [
      { product: 'Ria Dining Table', quantity: 1 },
      { product: 'Ria Dining Chair', quantity: 4 },
    ],
    versions: [riaVersion('Beige', 'BGE'), riaVersion('Grey', 'GRY')],
  },
  {
    name: 'Ria Dining Collection — 6 chairs',
    category: 'Dining',
    description: 'Sintered stone dining table and 6 upholstered chairs.',
    attributes: { Shape: 'Rectangle', 'Tabletop material': 'Sintered stone' },
    allowPieceRemoval: true,
    pieceRemovalRule: 'INDIVIDUAL_PRICES',
    setDiscount: { type: 'AMOUNT', value: '194.00' },
    items: [
      { product: 'Ria Dining Table', quantity: 1 },
      { product: 'Ria Dining Chair', quantity: 6 },
    ],
    versions: [riaVersion('Beige', 'BGE'), riaVersion('Grey', 'GRY')],
  },
  {
    name: 'Test Bistro Set',
    category: 'Dining',
    allowPieceRemoval: true,
    pieceRemovalRule: 'KEEP_SET_DISCOUNT',
    setDiscount: { type: 'AMOUNT', value: '66.00' },
    items: [
      { product: 'Test Bistro Chair', quantity: 4 },
      { product: 'Test Bistro Small Table', quantity: 1 },
    ],
    versions: [
      {
        name: 'Walnut',
        skus: { 'Test Bistro Chair': 'TST-CHR-WLN', 'Test Bistro Small Table': 'TST-TBL-WLN' },
      },
    ],
  },
];
