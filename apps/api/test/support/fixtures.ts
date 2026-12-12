/**
 * Minimal records for database-rule tests, inserted with plain SQL (bypassing the API on purpose).
 * Names and numbers are random, so fixtures never clash with each other or with seeded data.
 */
import { randomInt, randomUUID } from 'node:crypto';
import type pg from 'pg';

export type Queryable = Pick<pg.Client, 'query'>;

export const uniqueNumber = (): number => randomInt(1_000_000, 2_000_000_000);

/** Invoice 3.1 totals: items 349.00, discount 34.90, delivery 79.00, subtotal 393.10, GST 19.66, total 412.76. */
export async function insertInvoice(
  db: Queryable,
  ids: { customer: string; user: string },
  overrides: Record<string, string | number> = {},
): Promise<string> {
  const id = randomUUID();
  const row: Record<string, string | number> = {
    id,
    number: uniqueNumber(),
    customerId: ids.customer,
    createdById: ids.user,
    itemsTotal: '349.00',
    discountTotal: '34.90',
    deliveryCharge: '79.00',
    subtotal: '393.10',
    taxRatePct: '5',
    taxTotal: '19.66',
    total: '412.76',
    paymentDueDate: '2099-01-01',
    ...overrides,
  };
  const columns = Object.keys(row);
  await db.query(
    `INSERT INTO "Invoice" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(row),
  );
  return id;
}

/** One of every record the rules touch. Returns their ids. */
export async function insertFixtures(db: Queryable) {
  const s = randomUUID().slice(0, 8);
  const id = {
    role: randomUUID(),
    user: randomUUID(),
    customer: randomUUID(),
    showroom: randomUUID(),
    warehouse: randomUUID(),
    category: randomUUID(),
    taxCategory: randomUUID(),
    product: randomUUID(),
    variant: randomUUID(),
    piece: randomUUID(),
    sku: randomUUID(),
    setProduct: randomUUID(),
    setVariant: randomUUID(),
    setItem: randomUUID(),
    invoice: '',
    line: randomUUID(),
    component: randomUUID(),
    payment: randomUUID(),
    creditNote: randomUUID(),
    creditNoteLine: randomUUID(),
    refund: randomUUID(),
    storeCredit: randomUUID(),
    supplier: randomUUID(),
    goodsReceipt: randomUUID(),
    goodsReceiptLine: randomUUID(),
    supplierBill: randomUUID(),
    supplierPayment: randomUUID(),
    expenseCategory: randomUUID(),
    expense: randomUUID(),
    delivery: randomUUID(),
  };
  const q = (sql: string, params: unknown[]) => db.query(sql, params);

  await q(`INSERT INTO "Role" (id, name) VALUES ($1, $2)`, [id.role, `Role ${s}`]);
  await q(
    `INSERT INTO "User" (id, "fullName", username, "passwordHash", "roleId", "updatedAt") VALUES ($1, 'Test User', $2, 'x', $3, now())`,
    [id.user, `user_${s}`, id.role],
  );
  await q(`INSERT INTO "Customer" (id, "firstName", "updatedAt") VALUES ($1, 'Test', now())`, [
    id.customer,
  ]);
  await q(`INSERT INTO "Location" (id, name) VALUES ($1, $2), ($3, $4)`, [
    id.showroom,
    `Showroom ${s}`,
    id.warehouse,
    `Warehouse ${s}`,
  ]);
  await q(`INSERT INTO "Category" (id, name) VALUES ($1, $2)`, [id.category, `Category ${s}`]);
  await q(`INSERT INTO "TaxCategory" (id, name) VALUES ($1, $2)`, [id.taxCategory, `Tax ${s}`]);
  await q(
    `INSERT INTO "Product" (id, name, "categoryId", "taxCategoryId", "sellAs", "updatedAt") VALUES ($1, 'Fixture product', $2, $3, 'SINGLE', now())`,
    [id.product, id.category, id.taxCategory],
  );
  await q(`INSERT INTO "Variant" (id, "productId", name) VALUES ($1, $2, 'Walnut')`, [
    id.variant,
    id.product,
  ]);
  await q(`INSERT INTO "Piece" (id, "productId", name) VALUES ($1, $2, 'Fixture piece')`, [
    id.piece,
    id.product,
  ]);
  await q(
    `INSERT INTO "Sku" (id, code, "productId", "variantId", "pieceId", price, "avgCost") VALUES ($1, $2, $3, $4, $5, 349.00, 190.0000)`,
    [id.sku, `T-${s}`, id.product, id.variant, id.piece],
  );
  // A set built from the fixture product (calculations.md §18).
  await q(
    `INSERT INTO "Product" (id, name, "categoryId", "taxCategoryId", "sellAs", "updatedAt") VALUES ($1, 'Fixture set', $2, $3, 'SET', now())`,
    [id.setProduct, id.category, id.taxCategory],
  );
  await q(
    `INSERT INTO "Variant" (id, "productId", name, "setPrice") VALUES ($1, $2, 'Walnut', 1000.00)`,
    [id.setVariant, id.setProduct],
  );
  await q(`INSERT INTO "SetItem" (id, "setId", "itemId", quantity) VALUES ($1, $2, $3, 3)`, [
    id.setItem,
    id.setProduct,
    id.product,
  ]);
  await q(
    `INSERT INTO "SetItemSku" ("setItemId", "variantId", "skuId", "priceInSet") VALUES ($1, $2, $3, 349.00)`,
    [id.setItem, id.setVariant, id.sku],
  );
  await q(
    `INSERT INTO "StockLevel" ("skuId", "locationId", "onHand", "updatedAt") VALUES ($1, $2, 5, now())`,
    [id.sku, id.showroom],
  );

  id.invoice = await insertInvoice(db, id);
  await q(
    `INSERT INTO "InvoiceLine" (id, "invoiceId", "lineNo", "lineType", description, quantity, "unitPrice", "discountAmount", "lineTotal")
     VALUES ($1, $2, 1, 'ITEM', 'Oslo Coffee Table', 1, 349.00, 34.90, 314.10)`,
    [id.line, id.invoice],
  );
  await q(
    `INSERT INTO "InvoiceLineComponent" (id, "lineId", "skuId", "pieceName", quantity, "individualPrice", "allocatedAmount", "unitCost")
     VALUES ($1, $2, $3, 'Oslo Coffee Table', 1, 349.00, 314.10, 190.0000)`,
    [id.component, id.line, id.sku],
  );
  await q(
    `INSERT INTO "Payment" (id, number, "customerId", method, amount, "receivedById") VALUES ($1, $2, $3, 'CARD', 100.00, $4)`,
    [id.payment, uniqueNumber(), id.customer, id.user],
  );
  await q(
    `INSERT INTO "PaymentAllocation" ("paymentId", "invoiceId", amount) VALUES ($1, $2, 60.00)`,
    [id.payment, id.invoice],
  );
  await q(
    `INSERT INTO "CreditNote" (id, number, "invoiceId", reason, subtotal, "taxTotal", total, "createdById")
     VALUES ($1, $2, $3, 'RETURN', 10.00, 0.50, 10.50, $4)`,
    [id.creditNote, uniqueNumber(), id.invoice, id.user],
  );
  await q(
    `INSERT INTO "CreditNoteLine" (id, "creditNoteId", description, quantity, amount, "taxAmount") VALUES ($1, $2, 'Test', 1, 10.00, 0.50)`,
    [id.creditNoteLine, id.creditNote],
  );
  await q(
    `INSERT INTO "Refund" (id, "customerId", "creditNoteId", method, amount, "processedById") VALUES ($1, $2, $3, 'CARD', 10.50, $4)`,
    [id.refund, id.customer, id.creditNote, id.user],
  );
  await q(
    `INSERT INTO "StoreCreditTransaction" (id, "customerId", amount, source) VALUES ($1, $2, 25.00, 'ADJUSTMENT')`,
    [id.storeCredit, id.customer],
  );
  await q(`INSERT INTO "Supplier" (id, name) VALUES ($1, $2)`, [id.supplier, `Supplier ${s}`]);
  await q(
    `INSERT INTO "GoodsReceipt" (id, number, "supplierId", "locationId", "receivedById") VALUES ($1, $2, $3, $4, $5)`,
    [id.goodsReceipt, uniqueNumber(), id.supplier, id.warehouse, id.user],
  );
  await q(
    `INSERT INTO "GoodsReceiptLine" (id, "receiptId", "skuId", quantity, "unitCost") VALUES ($1, $2, $3, 1, 190.00)`,
    [id.goodsReceiptLine, id.goodsReceipt, id.sku],
  );
  await q(
    `INSERT INTO "SupplierBill" (id, "supplierId", "supplierBillNo", "billDate", subtotal, "taxTotal", total)
     VALUES ($1, $2, $3, '2026-11-01', 100.00, 5.00, 105.00)`,
    [id.supplierBill, id.supplier, `B-${s}`],
  );
  await q(
    `INSERT INTO "SupplierPayment" (id, "supplierId", "paidAt", method, amount, "createdById") VALUES ($1, $2, '2026-11-02', 'ETRANSFER', 105.00, $3)`,
    [id.supplierPayment, id.supplier, id.user],
  );
  await q(
    `INSERT INTO "SupplierPaymentAllocation" ("paymentId", "billId", amount) VALUES ($1, $2, 105.00)`,
    [id.supplierPayment, id.supplierBill],
  );
  await q(`INSERT INTO "ExpenseCategory" (id, name) VALUES ($1, $2)`, [
    id.expenseCategory,
    `Expense ${s}`,
  ]);
  await q(
    `INSERT INTO "Expense" (id, date, "categoryId", "amountTotal", "gstAmount", "paidWith", "createdById")
     VALUES ($1, '2026-11-20', $2, 52.50, 2.50, 'CARD', $3)`,
    [id.expense, id.expenseCategory, id.user],
  );
  await q(
    `INSERT INTO "Delivery" (id, number, "invoiceId", type, "fromLocationId") VALUES ($1, $2, $3, 'DELIVERY', $4)`,
    [id.delivery, uniqueNumber(), id.invoice, id.warehouse],
  );
  await q(`INSERT INTO "ActivityLog" (action, "userId") VALUES ('TEST', $1)`, [id.user]);
  await q(
    `INSERT INTO "StockMovement" ("skuId", "locationId", "qtyChange", reason, "unitCost", "sourceType", "sourceId", "userId")
     VALUES ($1, $2, 5, 'OPENING', 190.0000, 'TEST', $1, $3)`,
    [id.sku, id.showroom, id.user],
  );
  return id;
}

export type Fixtures = Awaited<ReturnType<typeof insertFixtures>>;
