/**
 * BASE seed — reference data every installation needs. Safe in production.
 * Roles, permissions, tax rates, tax categories, expense categories, product categories (once),
 * locations, document counters.
 *
 * Idempotent: it only adds what is missing. It never overwrites a row that already exists, so it
 * never resets a document counter or undoes a change the Owner made in Settings.
 */
import type { PrismaClient } from '../generated/prisma/client.js';
import type { CounterKey } from '../generated/prisma/enums.js';
import type { Tx } from '../db/transaction.js';

/** Permission codes enforced by the API (SRS 2.2). */
export const PERMISSIONS = {
  SALE_CREATE: 'Sell, make estimates, take payments',
  CUSTOMER_MANAGE: 'Add and edit customers',
  SET_PIECE_REMOVE: 'Remove a piece from a set at the POS (within the profit floor)',
  DISCOUNT_WITHIN_LIMIT: "Give discounts within the person's own limit",
  APPROVE_DISCOUNT: 'Approve discounts above a limit or below the profit floor (PIN)',
  RETURNS: 'Returns, refunds, exchanges and cancellations',
  EDIT_ORDER:
    'Edit an invoice before delivery (same number, new revision); approve edits with a PIN',
  PAYMENT_CONFIRM: 'Confirm that an e-Transfer arrived (or mark it not received)',
  SEE_COST_PROFIT: 'See purchase cost and profit',
  EXPENSE_ADD: 'Add expenses',
  DELIVERY_MANAGE: 'Schedule deliveries and mark them done',
  STOCK_MANAGE: 'Stock adjustments, transfers and counts',
  PRODUCTS_MANAGE: 'Add and edit products, and import them from Excel',
  PURCHASING: 'Purchase orders, goods receipts and supplier payments',
  SETTINGS_MANAGE: 'Settings, users, permissions and tax',
  REPORTS_ALL: 'All reports',
  REPORTS_OWN: 'Reports of own sales',
} as const;

export type PermissionCode = keyof typeof PERMISSIONS;

/** Default role templates (SRS 2.2). "If granted" items are added per person by the Owner. */
export const ROLE_TEMPLATES: Record<'Owner' | 'Manager' | 'Cashier', PermissionCode[]> = {
  Owner: Object.keys(PERMISSIONS) as PermissionCode[],
  Manager: [
    'SALE_CREATE',
    'EDIT_ORDER',
    'PAYMENT_CONFIRM',
    'CUSTOMER_MANAGE',
    'SET_PIECE_REMOVE',
    'DISCOUNT_WITHIN_LIMIT',
    'EXPENSE_ADD',
    'DELIVERY_MANAGE',
    'REPORTS_OWN',
  ],
  Cashier: [
    'SALE_CREATE',
    'CUSTOMER_MANAGE',
    'SET_PIECE_REMOVE',
    'DISCOUNT_WITHIN_LIMIT',
    'DELIVERY_MANAGE',
    'REPORTS_OWN',
  ],
};

const SHAPES = ['Rectangle', 'Round', 'Square', 'Oval'];

/**
 * Default categories with their category-specific fields (SRS 3.1). Width, depth and height are not
 * category fields: every product (each piece of a set) has them, as "W × D × H in". Added once, only while there
 * are no categories at all, so the Owner's own changes are never undone.
 */
export const DEFAULT_CATEGORIES: {
  name: string;
  /** Beds: a size per piece instead of W × D × H. */
  sizeOptions?: string[];
  attributes: {
    name: string;
    type: 'TEXT' | 'NUMBER' | 'SELECT';
    unit?: string;
    options?: string[];
    /** Must be filled in on every product of the category. */
    isRequired?: boolean;
  }[];
}[] = [
  {
    name: 'Sofas',
    attributes: [
      { name: 'Seats', type: 'NUMBER' },
      { name: 'Fabric', type: 'TEXT' },
    ],
  },
  {
    name: 'Beds',
    // The size is chosen per piece (Single, Double, Queen, King/Master), not as a detail.
    sizeOptions: ['Single', 'Double', 'Queen', 'King/Master'],
    attributes: [],
  },
  {
    name: 'Dining',
    attributes: [
      // Not required here: dining chairs are in this category too.
      { name: 'Shape', type: 'SELECT', options: SHAPES },
      { name: 'Tabletop material', type: 'TEXT' },
      { name: 'Seats', type: 'NUMBER' },
    ],
  },
  {
    name: 'Coffee Tables',
    attributes: [
      { name: 'Shape', type: 'SELECT', options: SHAPES, isRequired: true },
      { name: 'Tabletop material', type: 'TEXT' },
      { name: 'Base finish', type: 'TEXT' },
    ],
  },
  {
    name: 'Side Tables',
    attributes: [
      { name: 'Shape', type: 'SELECT', options: SHAPES, isRequired: true },
      { name: 'Tabletop material', type: 'TEXT' },
      { name: 'Base finish', type: 'TEXT' },
      { name: 'Diameter (in)', type: 'NUMBER', unit: 'in' },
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

const COUNTER_PREFIXES: Record<CounterKey, string> = {
  INVOICE: '',
  ESTIMATE: 'E-',
  QUOTATION: 'Q-',
  CREDIT_NOTE: 'CN-',
  RECEIPT: 'R-',
  DELIVERY_NOTE: 'DN-',
  PURCHASE_ORDER: 'PO-',
  GOODS_RECEIPT: 'GR-',
  SUPPLIER_RETURN: 'SR-',
  STOCK_TRANSFER: 'TR-',
};

/** Same rows as migration 20261213100000_services. Prices can be changed in Settings → Services. */
export const BASE_SERVICES = [
  {
    id: '7b6c1f0a-5a51-4d0e-9a51-000000000001',
    name: 'Assembly',
    defaultPrice: '75.00',
    allowNegative: false,
  },
  {
    id: '7b6c1f0a-5a51-4d0e-9a51-000000000002',
    name: 'Price adjustment',
    defaultPrice: '0.00',
    allowNegative: true,
  },
];

export interface BaseSeedOptions {
  /** First number for each counter that does not exist yet (default 1). Existing counters are never changed. */
  counterStarts?: Partial<Record<CounterKey, number>>;
}

export async function seedBase(prisma: PrismaClient, options: BaseSeedOptions = {}): Promise<void> {
  await prisma.$transaction((tx) => seedBaseInTx(tx, options), { timeout: 60_000 });
}

/** The base seed inside an existing transaction (used by the installer and tests). */
export async function seedBaseInTx(tx: Tx, options: BaseSeedOptions = {}): Promise<void> {
  // Permissions and role templates.
  for (const [code, description] of Object.entries(PERMISSIONS)) {
    await tx.permission.upsert({
      where: { code },
      update: { description },
      create: { code, description },
    });
  }
  for (const [name, codes] of Object.entries(ROLE_TEMPLATES)) {
    const role = await tx.role.upsert({ where: { name }, update: {}, create: { name } });
    for (const permissionCode of codes) {
      await tx.rolePermission.upsert({
        where: { roleId_permissionCode: { roleId: role.id, permissionCode } },
        update: {},
        create: { roleId: role.id, permissionCode },
      });
    }
  }

  // GST 5% from 2026-01-01 (effective-dated; old documents keep their snapshot).
  await tx.taxRate.upsert({
    where: { code_effectiveFrom: { code: 'GST', effectiveFrom: new Date('2026-01-01T00:00:00Z') } },
    update: {},
    create: { code: 'GST', ratePct: '5.0000', effectiveFrom: new Date('2026-01-01T00:00:00Z') },
  });

  for (const [name, isTaxable] of [
    ['Taxable (GST)', true],
    ['Exempt', false],
  ] as const) {
    await tx.taxCategory.upsert({ where: { name }, update: {}, create: { name, isTaxable } });
  }

  for (const [name, isSystem] of [
    ['Store purchase', false],
    ['Delivery payment', true], // created automatically when a delivery is done; cannot be removed
    ['Fuel', false],
    ['Repairs & maintenance', false],
    ['Other', false],
  ] as const) {
    await tx.expenseCategory.upsert({ where: { name }, update: {}, create: { name, isSystem } });
  }

  // Services (client 2026-12-13): by id, so a renamed one is not added again.
  for (const service of BASE_SERVICES)
    await tx.service.upsert({ where: { id: service.id }, update: {}, create: service });

  if ((await tx.category.count()) === 0) {
    for (const category of DEFAULT_CATEGORIES) {
      await tx.category.create({
        data: {
          name: category.name,
          usesDimensions: !category.sizeOptions,
          sizeOptions: category.sizeOptions ?? [],
          attributes: {
            create: category.attributes.map((attr, sortOrder) => ({
              sortOrder,
              name: attr.name,
              type: attr.type,
              unit: attr.unit ?? null,
              options: attr.options ?? [],
              isRequired: attr.isRequired ?? false,
            })),
          },
        },
      });
    }
  }

  for (const name of ['Showroom', 'Warehouse']) {
    await tx.location.upsert({ where: { name }, update: {}, create: { name } });
  }

  // Document counters: created once; never reset (numbers are never reused or skipped).
  for (const [key, prefix] of Object.entries(COUNTER_PREFIXES) as [CounterKey, string][]) {
    const start = options.counterStarts?.[key] ?? 1;
    if (!Number.isInteger(start) || start < 1)
      throw new Error(`Invalid start number for ${key}: ${start}`);
    await tx.documentCounter.upsert({
      where: { key },
      update: {},
      create: { key, prefix, nextNumber: start },
    });
  }
}
