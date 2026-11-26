/**
 * Sample data for local testing, taken from the approved screen mock-ups (docs/screens).
 * Values in [square brackets] are placeholders for real details the Owner fills in later.
 * Costs not shown on any screen are marked "sample" below.
 */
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
  postalCode: '[Postal code]',
  gstNumber: '[GST number]',
  returnPolicyText:
    'Returns and exchanges are accepted within 2 days. Refunds go to the original payment method or store credit. [Owner to confirm final wording]',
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

export const DEMO_SUPPLIERS = [
  { name: '[Supplier A]', notes: 'Sofas, recliners' },
  { name: '[Supplier B]', notes: 'Beds, mattresses, dining' },
  { name: '[Supplier C]', notes: 'Tables, chairs' },
];

const SHAPES = ['Rectangle', 'Round', 'Square', 'Oval'];

/** Categories with their category-specific fields (SRS 3.1). */
export const DEMO_CATEGORIES: {
  name: string;
  attributes: {
    name: string;
    type: 'TEXT' | 'NUMBER' | 'SELECT';
    unit?: string;
    options?: string[];
  }[];
}[] = [
  {
    name: 'Sofas',
    attributes: [
      { name: 'Seats', type: 'NUMBER' },
      { name: 'Fabric', type: 'TEXT' },
      { name: 'Dimensions', type: 'TEXT', unit: 'in' },
    ],
  },
  {
    name: 'Beds',
    attributes: [{ name: 'Size', type: 'SELECT', options: ['Twin', 'Double', 'Queen', 'King'] }],
  },
  {
    name: 'Dining',
    attributes: [
      { name: 'Shape', type: 'SELECT', options: SHAPES },
      { name: 'Tabletop material', type: 'TEXT' },
      { name: 'Seats', type: 'NUMBER' },
    ],
  },
  {
    name: 'Coffee Tables',
    attributes: [
      { name: 'Shape', type: 'SELECT', options: SHAPES },
      { name: 'Tabletop material', type: 'TEXT' },
      { name: 'Base finish', type: 'TEXT' },
      { name: 'Width (in)', type: 'NUMBER', unit: 'in' },
      { name: 'Depth (in)', type: 'NUMBER', unit: 'in' },
      { name: 'Height (in)', type: 'NUMBER', unit: 'in' },
    ],
  },
  {
    name: 'Side Tables',
    attributes: [
      { name: 'Shape', type: 'SELECT', options: SHAPES },
      { name: 'Tabletop material', type: 'TEXT' },
      { name: 'Base finish', type: 'TEXT' },
      { name: 'Diameter (in)', type: 'NUMBER', unit: 'in' },
      { name: 'Height (in)', type: 'NUMBER', unit: 'in' },
    ],
  },
  {
    name: 'Recliners',
    attributes: [
      { name: 'Fabric', type: 'TEXT' },
      { name: 'Mechanism', type: 'SELECT', options: ['Manual', 'Power'] },
    ],
  },
];

/** Stock of one SKU: sellable on hand per location, and damaged (not for sale). */
export interface DemoStock {
  showroom: number;
  warehouse: number;
  damagedShowroom?: number;
}

export interface DemoSku {
  code: string;
  variant: string;
  piece: string;
  price: string;
  cost: string;
  lowStockLevel: number;
  stock: DemoStock;
}

export interface DemoProduct {
  name: string;
  category: string;
  supplier: string;
  description?: string;
  sellAs: 'SINGLE' | 'SET';
  attributes?: Record<string, string | number>;
  allowPieceRemoval?: boolean;
  pieces: { name: string; dimensions?: string }[];
  /** Set sizes: name, price and pieces with quantities. */
  setSizes?: { name: string; price: string; components: { piece: string; quantity: number }[] }[];
  skus: DemoSku[];
}

const modernSofaPieces = [
  { piece: 'Sofa', code: 'SOF', price: '1699.99', cost: '900.00' },
  { piece: 'Loveseat', code: 'LOV', price: '1299.99', cost: '650.00' },
  { piece: 'Chair', code: 'CHR', price: '799.99', cost: '350.00' },
];

/** Opening stock per colour, same for each piece (AddProductSet mock-up: 2 + 5 + 3 = 10 complete sets). */
const modernSofaColours = [
  { variant: 'Black', code: 'BLK', stock: { showroom: 0, warehouse: 2 } },
  { variant: 'Grey', code: 'GRY', stock: { showroom: 1, warehouse: 4 } },
  { variant: 'Beige', code: 'BGE', stock: { showroom: 1, warehouse: 2 } },
];

export const DEMO_PRODUCTS: DemoProduct[] = [
  {
    name: 'Modern Sofa Set',
    category: 'Sofas',
    supplier: '[Supplier A]',
    description: 'Three-piece sofa set.',
    sellAs: 'SET',
    allowPieceRemoval: true,
    pieces: [
      { name: 'Sofa', dimensions: '88 × 35 × 31 in' },
      { name: 'Loveseat', dimensions: '72 × 35 × 31 in' },
      { name: 'Chair', dimensions: '36 × 35 × 31 in' },
    ],
    setSizes: [
      {
        name: 'Full set',
        price: '3599.99',
        components: [
          { piece: 'Sofa', quantity: 1 },
          { piece: 'Loveseat', quantity: 1 },
          { piece: 'Chair', quantity: 1 },
        ],
      },
    ],
    skus: modernSofaColours.flatMap((colour) =>
      modernSofaPieces.map((p) => ({
        code: `MOD-${p.code}-${colour.code}`,
        variant: colour.variant,
        piece: p.piece,
        price: p.price,
        cost: p.cost,
        lowStockLevel: 1,
        stock: colour.stock,
      })),
    ),
  },
  {
    name: 'Ria Dining Collection',
    category: 'Dining',
    supplier: '[Supplier B]',
    description: 'Sintered stone dining table and upholstered chairs.',
    sellAs: 'SET',
    attributes: { Shape: 'Rectangle', 'Tabletop material': 'Sintered stone' },
    pieces: [
      { name: 'Dining table', dimensions: '71 × 35 × 30 in' },
      { name: 'Dining chair', dimensions: '19 × 22 × 34 in' },
    ],
    setSizes: [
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
    ],
    skus: [
      {
        code: 'RIA-TBL-BGE',
        variant: 'Beige',
        piece: 'Dining table',
        price: '799.00',
        cost: '560.00',
        lowStockLevel: 1,
        stock: { showroom: 1, warehouse: 2 },
      },
      {
        code: 'RIA-CHR-BGE',
        variant: 'Beige',
        piece: 'Dining chair',
        price: '149.00',
        cost: '62.50',
        lowStockLevel: 4,
        stock: { showroom: 6, warehouse: 10 },
      },
      {
        code: 'RIA-TBL-GRY',
        variant: 'Grey',
        piece: 'Dining table',
        price: '799.00',
        cost: '560.00',
        lowStockLevel: 1,
        stock: { showroom: 0, warehouse: 1 },
      },
      {
        code: 'RIA-CHR-GRY',
        variant: 'Grey',
        piece: 'Dining chair',
        price: '149.00',
        cost: '62.50',
        lowStockLevel: 4,
        stock: { showroom: 4, warehouse: 4 },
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
        stock: { showroom: 2, warehouse: 3 },
      },
      {
        code: 'MIL-3-CHR',
        variant: 'Charcoal',
        piece: 'Milano Sofa 3-Seater',
        price: '1299.00',
        cost: '720.00',
        lowStockLevel: 1,
        stock: { showroom: 0, warehouse: 1 },
      },
      // Beige price from the quotation mock-up; cost is a sample (same as other colours).
      {
        code: 'MIL-3-BEI',
        variant: 'Beige',
        piece: 'Milano Sofa 3-Seater',
        price: '1349.00',
        cost: '720.00',
        lowStockLevel: 1,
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
        stock: { showroom: 1, warehouse: 2 },
      },
    ],
  },
  {
    name: 'Gold Pedestal Side Table',
    category: 'Side Tables',
    supplier: '[Supplier C]',
    sellAs: 'SINGLE',
    attributes: {
      Shape: 'Round',
      'Tabletop material': 'White marble',
      'Base finish': 'Gold',
      'Diameter (in)': 18,
    },
    pieces: [{ name: 'Gold Pedestal Side Table' }],
    skus: [
      {
        code: 'SIDE-WHT-GLD',
        variant: 'White marble / Gold',
        piece: 'Gold Pedestal Side Table',
        price: '249.00',
        cost: '95.00',
        lowStockLevel: 1,
        stock: { showroom: 1, warehouse: 3 },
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
        stock: { showroom: 2, warehouse: 0, damagedShowroom: 1 },
      },
    ],
  },
  {
    name: 'Nordic Bed Queen',
    category: 'Beds',
    supplier: '[Supplier B]',
    sellAs: 'SINGLE',
    attributes: { Size: 'Queen' },
    pieces: [{ name: 'Nordic Bed Queen' }],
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
        stock: { showroom: 1, warehouse: 2, damagedShowroom: 1 },
      },
    ],
  },
];

export const DEMO_CUSTOMERS = [
  {
    firstName: 'Sarah',
    lastName: 'Thompson',
    phone: '(403) 555-0142',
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
  { firstName: 'Daniel', lastName: 'Okafor', phone: '(587) 555-0119', type: 'REGULAR' },
  { firstName: 'Mark', lastName: 'Lee', phone: '(403) 555-0190', type: 'WALK_IN' },
  { firstName: 'Walk-in customer', lastName: null, phone: null, type: 'WALK_IN' },
] as const;
