/**
 * docs/database-rules.md — the database itself refuses bad data, even when the API is bypassed.
 * Plain SQL on a plain connection. Each test runs in a transaction that is rolled back afterwards.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { insertFixtures, insertInvoice, uniqueNumber, type Fixtures } from './support/fixtures.js';
import { testDatabaseUrl } from './support/test-database.js';

let db: pg.Client;
let fx: Fixtures;

beforeAll(async () => {
  db = new pg.Client({ connectionString: testDatabaseUrl() });
  await db.connect();
});
afterAll(async () => {
  await db.end();
});
beforeEach(async () => {
  await db.query('BEGIN');
  fx = await insertFixtures(db);
});
afterEach(async () => {
  await db.query('ROLLBACK');
});

/** The statement must be refused with an error matching `expected` (constraint name or rule code). */
async function refused(sql: string, params: unknown[], expected: RegExp): Promise<void> {
  await db.query('SAVEPOINT attempt');
  try {
    await db.query(sql, params);
  } catch (error) {
    await db.query('ROLLBACK TO SAVEPOINT attempt');
    const e = error as { constraint?: string; message: string };
    expect(`${e.constraint ?? ''} ${e.message}`).toMatch(expected);
    return;
  }
  await db.query('ROLLBACK TO SAVEPOINT attempt');
  throw new Error(`The database accepted something it must refuse:\n${sql}`);
}

/** The statement must succeed. */
async function allowed(sql: string, params: unknown[]): Promise<void> {
  await db.query(sql, params);
}

const lineSql = `INSERT INTO "InvoiceLine" (id, "invoiceId", "lineNo", "lineType", description, quantity, "unitPrice", "discountAmount", "lineTotal")
                 VALUES ($1, $2, $3, 'ITEM', 'Test', $4, $5, $6, $7)`;
const componentSql = `INSERT INTO "InvoiceLineComponent" (id, "lineId", "skuId", "pieceName", quantity, "individualPrice", "allocatedAmount", "unitCost")
                      VALUES ($1, $2, $3, 'Test', $4, 349.00, 314.10, 190.0000)`;
const paymentSql = `INSERT INTO "Payment" (id, number, "customerId", method, amount, "cashRounding", "receivedById") VALUES ($1, $2, $3, $4, $5, $6, $7)`;

describe('CHECK constraints', () => {
  it('StockLevel: stock can never go negative (on hand or damaged)', async () => {
    await refused(
      `UPDATE "StockLevel" SET "onHand" = -1 WHERE "skuId" = $1`,
      [fx.sku],
      /StockLevel_quantities_nonneg/,
    );
    await refused(
      `UPDATE "StockLevel" SET "damaged" = -1 WHERE "skuId" = $1`,
      [fx.sku],
      /StockLevel_quantities_nonneg/,
    );
  });

  it('SetItem: a piece quantity must be more than 0; set price and piece price never negative', async () => {
    await refused(
      `UPDATE "SetItem" SET quantity = 0 WHERE id = $1`,
      [fx.setItem],
      /SetItem_quantity_pos/,
    );
    await refused(
      `UPDATE "SetItemSku" SET "priceInSet" = -1 WHERE "setItemId" = $1`,
      [fx.setItem],
      /SetItemSku_price_nonneg/,
    );
    await refused(
      `UPDATE "Variant" SET "setPrice" = -1 WHERE id = $1`,
      [fx.setVariant],
      /Variant_setPrice_nonneg/,
    );
  });

  it('SetItem: a set is made of single items only, and each colour uses that item’s SKU', async () => {
    // A set inside a set is refused.
    await refused(
      `INSERT INTO "SetItem" (id, "setId", "itemId", quantity) VALUES (gen_random_uuid(), $1, $1, 1)`,
      [fx.setProduct],
      /SET_SHAPE/,
    );
    // A single item cannot have pieces.
    await refused(
      `UPDATE "SetItem" SET "setId" = $1 WHERE id = $2`,
      [fx.product, fx.setItem],
      /SET_SHAPE/,
    );
    // The SKU must belong to the item, the colour version to the set.
    await refused(
      `UPDATE "SetItemSku" SET "variantId" = $1 WHERE "setItemId" = $2`,
      [fx.variant, fx.setItem],
      /SET_SHAPE/,
    );
  });

  it('Sku: price, average cost and low-stock level are never negative', async () => {
    for (const column of ['price', 'avgCost', 'lowStockLevel']) {
      await refused(
        `UPDATE "Sku" SET "${column}" = -1 WHERE id = $1`,
        [fx.sku],
        /Sku_amounts_nonneg/,
      );
    }
  });

  it('InvoiceLine: quantity > 0, discount ≥ 0, total ≥ 0, total = round(qty × price) − discount', async () => {
    const line = (lineNo: number, qty: number, price: string, discount: string, total: string) => [
      randomUUID(),
      fx.invoice,
      lineNo,
      qty,
      price,
      discount,
      total,
    ];
    await refused(lineSql, line(2, 0, '349.00', '0', '0'), /InvoiceLine_quantity_pos/);
    await refused(lineSql, line(3, 1, '349.00', '-1.00', '350.00'), /InvoiceLine_discount_nonneg/);
    await refused(lineSql, line(4, 1, '349.00', '0', '300.00'), /InvoiceLine_total_formula/);
    await refused(lineSql, line(5, 1, '349.00', '400.00', '-51.00'), /InvoiceLine_total_nonneg/);
    await allowed(lineSql, line(6, 2, '149.00', '0', '298.00'));
  });

  it('InvoiceLineComponent: quantity > 0; delivered and returned between 0 and quantity', async () => {
    await refused(
      componentSql,
      [randomUUID(), fx.line, fx.sku, 0],
      /InvoiceLineComponent_quantity_pos/,
    );
    await refused(
      `UPDATE "InvoiceLineComponent" SET "deliveredQty" = 2 WHERE id = $1`,
      [fx.component],
      /InvoiceLineComponent_delivered_(range|cancelled)/,
    );
    await refused(
      `UPDATE "InvoiceLineComponent" SET "returnedQty" = -1 WHERE id = $1`,
      [fx.component],
      /InvoiceLineComponent_returned_range/,
    );
    // Client 2026-12-28: cancelled units (not delivered) — never more than the piece, never also delivered.
    await refused(
      `UPDATE "InvoiceLineComponent" SET "cancelledQty" = -1 WHERE id = $1`,
      [fx.component],
      /InvoiceLineComponent_cancelled_range/,
    );
    await refused(
      `UPDATE "InvoiceLineComponent" SET "deliveredQty" = 1, "cancelledQty" = 1 WHERE id = $1`,
      [fx.component],
      /InvoiceLineComponent_delivered_cancelled/,
    );
    await allowed(`UPDATE "InvoiceLineComponent" SET "cancelledQty" = 1 WHERE id = $1`, [
      fx.component,
    ]);
    await allowed(`UPDATE "InvoiceLineComponent" SET "cancelledQty" = 0 WHERE id = $1`, [
      fx.component,
    ]);
    // A delivered piece can later be returned: both may be 1 on a 1-unit piece.
    await allowed(
      `UPDATE "InvoiceLineComponent" SET "deliveredQty" = 1, "returnedQty" = 1 WHERE id = $1`,
      [fx.component],
    );
  });

  it('Invoice: the subtotal formula is enforced', async () => {
    await refusedInvoice({ subtotal: '400.00', total: '419.66' }, /Invoice_subtotal_formula/);
  });

  it('Invoice: the total formula is enforced', async () => {
    await refusedInvoice({ total: '500.00' }, /Invoice_total_formula/);
  });

  it('Invoice: amount paid and credited are never negative, and never add up to more than the total', async () => {
    await refused(
      `UPDATE "Invoice" SET "amountPaid" = -1 WHERE id = $1`,
      [fx.invoice],
      /Invoice_paid_nonneg/,
    );
    await refused(
      `UPDATE "Invoice" SET "amountCredited" = -1 WHERE id = $1`,
      [fx.invoice],
      /Invoice_credited_nonneg/,
    );
    await refused(
      `UPDATE "Invoice" SET "amountPaid" = 400.00, "amountCredited" = 20.00 WHERE id = $1`,
      [fx.invoice],
      /Invoice_not_overpaid/,
    );
    await allowed(`UPDATE "Invoice" SET "amountPaid" = 412.76 WHERE id = $1`, [fx.invoice]);
  });

  it('CreditNote: total = subtotal + GST, and more than 0', async () => {
    const sql = `INSERT INTO "CreditNote" (id, number, "invoiceId", reason, subtotal, "taxTotal", total, "createdById")
                 VALUES ($1, $2, $3, 'RETURN', $4, $5, $6, $7)`;
    const note = (sub: string, tax: string, total: string) => [
      randomUUID(),
      uniqueNumber(),
      fx.invoice,
      sub,
      tax,
      total,
      fx.user,
    ];
    await refused(sql, note('314.10', '15.71', '330.00'), /CreditNote_total_formula/);
    await refused(sql, note('0', '0', '0'), /CreditNote_total_pos/);
  });

  it('Payment: amount > 0; cash rounding only for CASH and at most 2¢', async () => {
    const pay = (method: string, amount: string, rounding: string) => [
      randomUUID(),
      uniqueNumber(),
      fx.customer,
      method,
      amount,
      rounding,
      fx.user,
    ];
    await refused(paymentSql, pay('CARD', '0', '0'), /Payment_amount_pos/);
    await refused(paymentSql, pay('CARD', '361.19', '0.01'), /Payment_rounding_cash_only/);
    await refused(paymentSql, pay('CASH', '361.19', '0.03'), /Payment_rounding_max_2c/);
    await allowed(paymentSql, pay('CASH', '361.19', '0.01'));
    await allowed(paymentSql, pay('CASH', '10.02', '-0.02'));
  });

  it('PaymentAllocation and SupplierPaymentAllocation: amount > 0', async () => {
    const payment = randomUUID();
    await allowed(paymentSql, [
      payment,
      uniqueNumber(),
      fx.customer,
      'CARD',
      '50.00',
      '0',
      fx.user,
    ]);
    await refused(
      `INSERT INTO "PaymentAllocation" ("paymentId", "invoiceId", amount) VALUES ($1, $2, 0)`,
      [payment, fx.invoice],
      /PaymentAllocation_amount_pos/,
    );
    const supplierPayment = randomUUID();
    await allowed(
      `INSERT INTO "SupplierPayment" (id, "supplierId", "paidAt", method, amount, "createdById") VALUES ($1, $2, '2026-11-03', 'CASH', 10.00, $3)`,
      [supplierPayment, fx.supplier, fx.user],
    );
    await refused(
      `INSERT INTO "SupplierPaymentAllocation" ("paymentId", "billId", amount) VALUES ($1, $2, 0)`,
      [supplierPayment, fx.supplierBill],
      /SupplierPaymentAllocation_amount_pos/,
    );
  });

  it('Expense: amount > 0 and GST between 0 and the amount', async () => {
    await refused(
      `UPDATE "Expense" SET "amountTotal" = 0, "gstAmount" = 0 WHERE id = $1`,
      [fx.expense],
      /Expense_amount_pos/,
    );
    await refused(
      `UPDATE "Expense" SET "gstAmount" = 60.00 WHERE id = $1`,
      [fx.expense],
      /Expense_gst_range/,
    );
    await refused(
      `UPDATE "Expense" SET "gstAmount" = -1 WHERE id = $1`,
      [fx.expense],
      /Expense_gst_range/,
    );
  });

  it('Delivery: driver pay ≥ 0; a DONE delivery has a done time', async () => {
    await refused(
      `UPDATE "Delivery" SET "driverPay" = -1 WHERE id = $1`,
      [fx.delivery],
      /Delivery_driver_pay_nonneg/,
    );
    await refused(
      `UPDATE "Delivery" SET status = 'DONE' WHERE id = $1`,
      [fx.delivery],
      /Delivery_done_has_time/,
    );
    await allowed(
      `UPDATE "Delivery" SET status = 'DONE', "doneAt" = now(), "driverPay" = 60.00 WHERE id = $1`,
      [fx.delivery],
    );
  });

  it('User: discount limit between 0% and 100%', async () => {
    await refused(
      `UPDATE "User" SET "discountLimitPct" = 101 WHERE id = $1`,
      [fx.user],
      /User_discount_limit_range/,
    );
    await refused(
      `UPDATE "User" SET "discountLimitPct" = -1 WHERE id = $1`,
      [fx.user],
      /User_discount_limit_range/,
    );
  });

  it('BusinessSettings: one row (id 1); minimum profit 0–100%; return window ≥ 0', async () => {
    const sql = `INSERT INTO "BusinessSettings" (id, "businessName", "addressLine", city, "postalCode", "returnPolicyText", "minProfitPct", "returnWindowDays", "updatedAt")
                 VALUES ($1, 'Test', 'Test', 'Calgary', 'T0T 0T0', 'Test', $2, $3, now())
                 ON CONFLICT (id) DO UPDATE SET "minProfitPct" = EXCLUDED."minProfitPct", "returnWindowDays" = EXCLUDED."returnWindowDays"`;
    await refused(sql, [2, 15, 2], /BusinessSettings_single_row/);
    await refused(sql, [1, 101, 2], /BusinessSettings_min_profit_range/);
    await refused(sql, [1, 15, -1], /BusinessSettings_return_window_nonneg/);
  });

  it('DocumentCounter: next number ≥ 1', async () => {
    await refused(
      `INSERT INTO "DocumentCounter" (key, prefix, "nextNumber") VALUES ('STOCK_TRANSFER', 'TR-', 0)
       ON CONFLICT (key) DO UPDATE SET "nextNumber" = 0`,
      [],
      /DocumentCounter_next_pos/,
    );
  });

  it('StockTransfer: from and to locations must differ', async () => {
    await refused(
      `INSERT INTO "StockTransfer" (id, number, "fromLocationId", "toLocationId", "userId") VALUES ($1, $2, $3, $3, $4)`,
      [randomUUID(), uniqueNumber(), fx.showroom, fx.user],
      /StockTransfer_different_locations/,
    );
  });
});

/** An invoice insert that must be refused. */
async function refusedInvoice(overrides: Record<string, string>, expected: RegExp): Promise<void> {
  await db.query('SAVEPOINT attempt');
  await expect(insertInvoice(db, fx, overrides)).rejects.toThrow(expected);
  await db.query('ROLLBACK TO SAVEPOINT attempt');
}

describe('Trigger 1: append-only tables', () => {
  it.each(['ActivityLog', 'StockMovement'])(
    '%s rows can never be changed, deleted or truncated',
    async (table) => {
      await refused(`UPDATE "${table}" SET "at" = now() - interval '1 day'`, [], /APPEND_ONLY/);
      await refused(`DELETE FROM "${table}"`, [], /APPEND_ONLY/);
      await refused(`TRUNCATE "${table}"`, [], /APPEND_ONLY/);
    },
  );
});

describe('Trigger 2: money and stock documents are never deleted', () => {
  const rows: [string, string, keyof Fixtures][] = [
    ['Invoice', 'id', 'invoice'],
    ['InvoiceLine', 'id', 'line'],
    ['InvoiceLineComponent', 'id', 'component'],
    ['CreditNote', 'id', 'creditNote'],
    ['CreditNoteLine', 'id', 'creditNoteLine'],
    ['Payment', 'id', 'payment'],
    ['PaymentAllocation', 'paymentId', 'payment'],
    ['Refund', 'id', 'refund'],
    ['StoreCreditTransaction', 'id', 'storeCredit'],
    ['Expense', 'id', 'expense'],
    ['GoodsReceipt', 'id', 'goodsReceipt'],
    ['GoodsReceiptLine', 'id', 'goodsReceiptLine'],
    ['SupplierBill', 'id', 'supplierBill'],
    ['SupplierPayment', 'id', 'supplierPayment'],
  ];

  it.each(rows)('deleting from %s is refused', async (table, column, key) => {
    await refused(`DELETE FROM "${table}" WHERE "${column}" = $1`, [fx[key]], /NO_DELETE/);
  });

  it('emptying a whole table (TRUNCATE) is refused too', async () => {
    await refused(`TRUNCATE "StoreCreditTransaction"`, [], /NO_DELETE/);
  });
});

describe('Trigger 3: issued invoices are frozen', () => {
  it('Invoice: amounts, customer and number cannot change', async () => {
    await refused(
      `UPDATE "Invoice" SET total = 500.00, "taxTotal" = 106.90 WHERE id = $1`,
      [fx.invoice],
      /INVOICE_FROZEN/,
    );
    await refused(
      `UPDATE "Invoice" SET number = number + 1 WHERE id = $1`,
      [fx.invoice],
      /INVOICE_FROZEN/,
    );
    const otherCustomer = randomUUID();
    await allowed(
      `INSERT INTO "Customer" (id, "firstName", "updatedAt") VALUES ($1, 'Other', now())`,
      [otherCustomer],
    );
    await refused(
      `UPDATE "Invoice" SET "customerId" = $2 WHERE id = $1`,
      [fx.invoice, otherCustomer],
      /INVOICE_FROZEN/,
    );
  });

  it('Invoice: status, amount paid, amount credited and notes may change', async () => {
    await allowed(
      `UPDATE "Invoice" SET status = 'COMPLETED', "amountPaid" = 60.00, "amountCredited" = 10.50, notes = 'Delivered' WHERE id = $1`,
      [fx.invoice],
    );
  });

  it('InvoiceLine: nothing may change', async () => {
    await refused(
      `UPDATE "InvoiceLine" SET description = 'Changed' WHERE id = $1`,
      [fx.line],
      /INVOICE_FROZEN/,
    );
  });

  it('InvoiceLineComponent: only delivered and returned quantities may change', async () => {
    await refused(
      `UPDATE "InvoiceLineComponent" SET "allocatedAmount" = 300.00 WHERE id = $1`,
      [fx.component],
      /INVOICE_FROZEN/,
    );
    await refused(
      `UPDATE "InvoiceLineComponent" SET "unitCost" = 1 WHERE id = $1`,
      [fx.component],
      /INVOICE_FROZEN/,
    );
    await allowed(`UPDATE "InvoiceLineComponent" SET "deliveredQty" = 1 WHERE id = $1`, [
      fx.component,
    ]);
  });
});

describe('Trigger 4: payment allocation limits', () => {
  const allocate = `INSERT INTO "PaymentAllocation" ("paymentId", "invoiceId", amount) VALUES ($1, $2, $3)`;

  it('a payment cannot be allocated for more than its amount', async () => {
    // Payment 100.00 already has 60.00 on the invoice; 50.00 more on another invoice is too much.
    const invoice2 = await insertInvoice(db, fx);
    await refused(allocate, [fx.payment, invoice2, '50.00'], /ALLOCATION_LIMIT.*payment amount/);
    await allowed(allocate, [fx.payment, invoice2, '40.00']);
  });

  it('an invoice cannot receive more than its total less credit notes', async () => {
    const big = randomUUID();
    await allowed(paymentSql, [
      big,
      uniqueNumber(),
      fx.customer,
      'ETRANSFER',
      '1000.00',
      '0',
      fx.user,
    ]);
    // 60.00 already allocated; total 412.76 → at most 352.76 more.
    await refused(allocate, [big, fx.invoice, '352.77'], /ALLOCATION_LIMIT.*exceed its total/);
    await db.query(`UPDATE "Invoice" SET "amountCredited" = 100.00 WHERE id = $1`, [fx.invoice]);
    await refused(allocate, [big, fx.invoice, '252.77'], /ALLOCATION_LIMIT/);
    await allowed(allocate, [big, fx.invoice, '252.76']);
  });
});

describe('Trigger 5: store credit never goes below 0', () => {
  const credit = `INSERT INTO "StoreCreditTransaction" (id, "customerId", amount, source) VALUES ($1, $2, $3, 'USED_IN_PAYMENT')`;

  it('using more store credit than the customer has is refused', async () => {
    // The customer has 25.00.
    await refused(credit, [randomUUID(), fx.customer, '-25.01'], /STORE_CREDIT_NEGATIVE/);
    await allowed(credit, [randomUUID(), fx.customer, '-25.00']);
    await refused(credit, [randomUUID(), fx.customer, '-0.01'], /STORE_CREDIT_NEGATIVE/);
  });
});

describe('Search indexes', () => {
  it('pg_trgm is enabled and the search indexes exist', async () => {
    const { rows } = await db.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE indexname IN
        ('Customer_search_trgm_idx', 'Product_name_trgm_idx', 'Sku_code_trgm_idx', 'Customer_email_lower_idx',
         'StockReservation_active_sku_idx', 'OutboxEvent_unsent_idx') ORDER BY 1`,
    );
    expect(rows.map((r) => r.indexname)).toHaveLength(6);
    const ext = await db.query(`SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'`);
    expect(ext.rowCount).toBe(1);
  });
});
