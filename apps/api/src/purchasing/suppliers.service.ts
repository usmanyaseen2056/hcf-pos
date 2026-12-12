/**
 * Suppliers, their bills, payments, returns and ledger (SRS 7, calculations.md §16).
 * Owner decisions 2026-12-02: a supplier return credits cost + GST; the credit goes on a bill (the
 * chosen one first, then the oldest open ones) and what is left is used by the next bill; a payment
 * is never more than what is owed on the ticked bills (no deposits before go-live); anyone with
 * PURCHASING sees the costs.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  allocateSupplierPayment,
  applySupplierCredit,
  billOpen,
  billState,
  documentTotal,
  money,
  purchaseTotals,
  round2,
  sum,
  supplierBalance,
} from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { DEFAULT_TIME_ZONE, shopDate } from '../common/shop-time.js';
import { nextNumber } from '../db/document-numbers.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import type { SupplierPayMethod } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StockService } from '../stock/stock.service.js';
import { costText, itemName, OrdersService } from './orders.service.js';

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

export const SupplierSchema = z.object({
  name: z.string().trim().min(1, 'Write the supplier name.').max(120),
  contactName: text(120),
  phone: text(40),
  email: z
    .union([z.email('Write a valid email address').max(120), z.literal('')])
    .nullish()
    .transform((v) => v || null),
  address: text(300),
  gstNumber: text(40),
  notes: text(1000),
  isActive: z.boolean().default(true),
});
export type SupplierInput = z.output<typeof SupplierSchema>;

export const BillSchema = z.object({
  supplierId: z.uuid(),
  supplierBillNo: z.string().trim().min(1, "Write the supplier's bill number.").max(40),
  goodsReceiptId: z.uuid().nullish(),
  billDate: z.iso.date(),
  dueDate: z.iso.date().nullish(),
  subtotal: costText,
  taxTotal: costText,
});
export type BillInput = z.output<typeof BillSchema>;

export const SupplierPaymentSchema = z.object({
  supplierId: z.uuid(),
  paidAt: z.iso.date(),
  method: z.enum(['ETRANSFER', 'CARD', 'CASH', 'CHEQUE']),
  amount: costText,
  reference: text(60),
  /** The bills it pays, shared oldest first. */
  billIds: z.array(z.uuid()).min(1, 'Tick the bill(s) this pays.').max(100),
});
export type SupplierPaymentInput = z.output<typeof SupplierPaymentSchema>;

export const SupplierReturnSchema = z.object({
  supplierId: z.uuid(),
  /** The bill the credit goes on first (then the oldest open ones). */
  billId: z.uuid().nullish(),
  /** GST on the credit as on the supplier's paper; default 5% of the amount. */
  taxTotal: costText.nullish(),
  note: text(500),
  lines: z
    .array(
      z.object({
        skuId: z.uuid(),
        locationId: z.uuid(),
        condition: z.enum(['DAMAGED', 'SELLABLE']),
        quantity: z.number().int().min(1).max(10_000),
        unitCost: costText,
      }),
    )
    .min(1, 'Choose what goes back.')
    .max(100),
});
export type SupplierReturnInput = z.output<typeof SupplierReturnSchema>;

export const METHOD_LABEL: Record<SupplierPayMethod, string> = {
  ETRANSFER: 'e-Transfer',
  CARD: 'Card',
  CASH: 'Cash',
  CHEQUE: 'Cheque',
};

const notFound = (what: string) =>
  new AppError('NOT_FOUND', `${what} not found.`, HttpStatus.NOT_FOUND);
const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);
const day = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (d: string) => new Date(`${d}T00:00:00Z`);
const s2 = (v: { toString(): string }) => money(v.toString()).toFixed(2);

@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly activity: ActivityService,
    private readonly orders: OrdersService,
    private readonly clock: Clock,
  ) {}

  // ── Suppliers ─────────────────────────────────────────────────────────

  /** Every supplier with what we owe, and the totals for the cards on top. */
  async list(search?: string) {
    const q = search?.trim();
    const suppliers = await this.prisma.supplier.findMany({
      where: q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { notes: { contains: q, mode: 'insensitive' } },
              { contactName: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {},
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: {
        bills: { where: { status: { not: 'VOID' } }, select: { total: true, status: true } },
        payments: { select: { amount: true, paidAt: true } },
        returns: { select: { creditAmount: true } },
        purchaseOrders: {
          where: { status: { in: ['DRAFT', 'SENT', 'PARTIALLY_RECEIVED'] } },
          select: { id: true },
        },
      },
    });
    const tz = await this.timeZone();
    const month = shopDate(this.clock.now(), tz).slice(0, 7);
    const rows = suppliers.map((s) => ({
      id: s.id,
      name: s.name,
      notes: s.notes,
      contactName: s.contactName,
      phone: s.phone,
      email: s.email,
      address: s.address,
      gstNumber: s.gstNumber,
      isActive: s.isActive,
      balance: supplierBalance({
        bills: s.bills.map((b) => b.total.toString()),
        payments: s.payments.map((p) => p.amount.toString()),
        credits: s.returns.map((r) => r.creditAmount.toString()),
      }).toFixed(2),
      unpaidBills: s.bills.filter((b) => b.status !== 'PAID').length,
      openOrders: s.purchaseOrders.length,
      paidThisMonth: sum(
        s.payments.filter((p) => day(p.paidAt).startsWith(month)).map((p) => p.amount.toString()),
      ).toFixed(2),
    }));
    return {
      suppliers: rows,
      totals: {
        weOwe: sum(rows.map((r) => (money(r.balance).greaterThan(0) ? r.balance : '0'))).toFixed(2),
        unpaidBills: rows.reduce((n, r) => n + r.unpaidBills, 0),
        paidThisMonth: sum(rows.map((r) => r.paidThisMonth)).toFixed(2),
        openOrders: rows.reduce((n, r) => n + r.openOrders, 0),
      },
    };
  }

  async create(input: SupplierInput, by: AuthContext) {
    await this.uniqueName(input.name);
    const s = await this.prisma.supplier.create({ data: input });
    await this.log(this.prisma, by, 'SUPPLIER_ADDED', 'Supplier', s.id, { name: s.name });
    return { id: s.id };
  }

  async update(id: string, input: SupplierInput, by: AuthContext) {
    const before = await this.prisma.supplier.findUnique({ where: { id } });
    if (!before) throw notFound('Supplier');
    await this.uniqueName(input.name, id);
    await this.prisma.supplier.update({ where: { id }, data: input });
    await this.log(this.prisma, by, 'SUPPLIER_CHANGED', 'Supplier', id, {
      name: input.name,
      ...(before.isActive !== input.isActive ? { active: input.isActive } : {}),
    });
    return { id };
  }

  private async uniqueName(name: string, exceptId?: string) {
    const other = await this.prisma.supplier.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
    });
    if (other) throw refuse('SUPPLIER_EXISTS', `There is already a supplier called ${other.name}.`);
  }

  // ── Ledger ────────────────────────────────────────────────────────────

  /** Bills, payments and returns in date order with the running balance (Suppliers mock-up). */
  async ledger(supplierId: string) {
    const s = await this.prisma.supplier.findUnique({
      where: { id: supplierId },
      include: {
        bills: { include: { goodsReceipt: { include: { po: true } } } },
        payments: { include: { allocations: { include: { bill: true } } } },
        returns: {
          include: { lines: { include: { sku: { include: { product: true, piece: true } } } } },
        },
      },
    });
    if (!s) throw notFound('Supplier');
    type Entry = {
      date: string;
      order: number;
      kind: 'BILL' | 'PAYMENT' | 'RETURN';
      id: string;
      document: string;
      bill: string | null;
      paid: string | null;
      void?: boolean;
    };
    const entries: Entry[] = [
      ...s.bills.map((b) => ({
        date: day(b.billDate),
        order: 0,
        kind: 'BILL' as const,
        id: b.id,
        document: `Bill ${b.supplierBillNo}${b.goodsReceipt?.po ? ` (PO-${b.goodsReceipt.po.number})` : ''}${b.status === 'VOID' ? ' — void' : ''}`,
        bill: b.status === 'VOID' ? null : s2(b.total),
        paid: null,
        void: b.status === 'VOID',
      })),
      ...s.payments.map((p) => ({
        date: day(p.paidAt),
        order: 1,
        kind: 'PAYMENT' as const,
        id: p.id,
        document: `Payment · ${METHOD_LABEL[p.method]}${p.reference ? ` · ${p.reference}` : ''} → ${p.allocations.map((a) => a.bill.supplierBillNo).join(', ')}`,
        bill: null,
        paid: s2(p.amount),
      })),
      ...s.returns.map((r) => ({
        date: day(r.at),
        order: 2,
        kind: 'RETURN' as const,
        id: r.id,
        document: `Supplier return SR-${r.number} (${r.lines.map((l) => `${l.quantity} × ${itemName(l.sku)}${l.fromStatus === 'DAMAGED' ? ', damaged' : ''}`).join('; ')})`,
        bill: null,
        paid: s2(r.creditAmount),
      })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
    let balance = money('0');
    const rows = entries.map((e) => {
      if (e.bill) balance = balance.plus(e.bill);
      if (e.paid) balance = balance.minus(e.paid);
      return { ...e, balance: balance.toFixed(2) };
    });
    const bills = s.bills
      .filter((b) => b.status !== 'VOID')
      .sort((a, b) => a.billDate.getTime() - b.billDate.getTime());
    const unusedCredit = sum(
      await Promise.all(s.returns.map((r) => this.creditLeft(this.prisma, r.id))),
    );
    return {
      supplier: { id: s.id, name: s.name, email: s.email, phone: s.phone, isActive: s.isActive },
      entries: rows,
      balance: balance.toFixed(2),
      unusedCredit: unusedCredit.toFixed(2),
      bills: s.bills
        .sort((a, b) => b.billDate.getTime() - a.billDate.getTime())
        .map((b) => ({
          id: b.id,
          supplierBillNo: b.supplierBillNo,
          billDate: day(b.billDate),
          dueDate: b.dueDate ? day(b.dueDate) : null,
          po: b.goodsReceipt?.po ? `PO-${b.goodsReceipt.po.number}` : null,
          subtotal: s2(b.subtotal),
          taxTotal: s2(b.taxTotal),
          total: s2(b.total),
          paid: s2(b.amountPaid),
          credited: s2(b.amountCredited),
          open:
            b.status === 'VOID'
              ? '0.00'
              : billOpen(
                  b.total.toString(),
                  b.amountPaid.toString(),
                  b.amountCredited.toString(),
                ).toFixed(2),
          status: b.status,
        })),
      openBills: bills
        .filter((b) => b.status !== 'PAID')
        .map((b) => ({
          id: b.id,
          supplierBillNo: b.supplierBillNo,
          billDate: day(b.billDate),
          open: billOpen(
            b.total.toString(),
            b.amountPaid.toString(),
            b.amountCredited.toString(),
          ).toFixed(2),
        })),
    };
  }

  /** Goods receipts of this supplier with no bill yet, with the amounts to pre-fill a bill. */
  async receiptsToBill(supplierId: string) {
    const receipts = await this.prisma.goodsReceipt.findMany({
      where: { supplierId, bills: { none: { status: { not: 'VOID' } } } },
      include: { lines: true, po: true },
      orderBy: { number: 'asc' },
    });
    const gst = await this.orders.gstPct();
    return receipts.map((r) => {
      const t = purchaseTotals(
        r.lines.map((l) => ({
          quantity: l.quantity + l.damagedQty,
          unitCost: l.unitCost.toString(),
        })),
        gst,
      );
      return {
        id: r.id,
        label: `GR-${r.number}`,
        po: r.po ? `PO-${r.po.number}` : null,
        date: day(r.receivedAt),
        subtotal: t.subtotal.toFixed(2),
        taxTotal: t.gst.toFixed(2),
        total: t.total.toFixed(2),
      };
    });
  }

  // ── Bills ─────────────────────────────────────────────────────────────

  async addBill(input: BillInput, by: AuthContext) {
    const total = documentTotal(input.subtotal, input.taxTotal);
    return runInTransaction(this.prisma, async (tx) => {
      const supplier = await this.lockSupplier(tx, input.supplierId);
      if (input.goodsReceiptId) {
        const gr = await tx.goodsReceipt.findUnique({
          where: { id: input.goodsReceiptId },
          include: { bills: { where: { status: { not: 'VOID' } } } },
        });
        if (!gr || gr.supplierId !== supplier.id) throw notFound('Goods receipt');
        if (gr.bills.length > 0)
          throw refuse(
            'ALREADY_BILLED',
            `GR-${gr.number} already has bill ${gr.bills[0]!.supplierBillNo}.`,
          );
      }
      const dup = await tx.supplierBill.findUnique({
        where: {
          supplierId_supplierBillNo: {
            supplierId: supplier.id,
            supplierBillNo: input.supplierBillNo,
          },
        },
      });
      if (dup)
        throw refuse(
          'BILL_EXISTS',
          `Bill ${input.supplierBillNo} of ${supplier.name} is entered already.`,
        );
      const bill = await tx.supplierBill.create({
        data: {
          supplierId: supplier.id,
          supplierBillNo: input.supplierBillNo,
          goodsReceiptId: input.goodsReceiptId ?? null,
          billDate: dateOnly(input.billDate),
          dueDate: input.dueDate ? dateOnly(input.dueDate) : null,
          subtotal: input.subtotal,
          taxTotal: input.taxTotal,
          total: total.toFixed(2),
        },
      });
      // Supplier credit not used yet goes on the new bill (calculations.md 16.7).
      const used = await this.useUnusedCredit(tx, supplier.id, bill.id);
      await this.log(tx, by, 'SUPPLIER_BILL_ADDED', 'SupplierBill', bill.id, {
        supplier: supplier.name,
        bill: input.supplierBillNo,
        subtotal: input.subtotal,
        gst: input.taxTotal,
        total: total.toFixed(2),
        ...(used.greaterThan(0) ? { supplierCreditApplied: used.toFixed(2) } : {}),
      });
      return { id: bill.id, total: total.toFixed(2), creditApplied: used.toFixed(2) };
    });
  }

  /** A bill typed by mistake: void it (only while nothing is paid or credited on it). */
  async voidBill(id: string, reason: string, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "SupplierBill" WHERE id = ${id}::uuid FOR UPDATE`;
      if (rows.length === 0) throw notFound('Bill');
      const bill = await tx.supplierBill.findUniqueOrThrow({ where: { id } });
      if (bill.status === 'VOID') throw refuse('BILL_VOID', 'This bill is void already.');
      if (bill.amountPaid.greaterThan(0) || bill.amountCredited.greaterThan(0))
        throw refuse(
          'BILL_PAID',
          'Something is paid or credited on this bill, so it cannot be voided.',
        );
      await tx.supplierBill.update({ where: { id }, data: { status: 'VOID' } });
      await this.log(tx, by, 'SUPPLIER_BILL_VOIDED', 'SupplierBill', id, {
        bill: bill.supplierBillNo,
        total: s2(bill.total),
        reason,
      });
      return { id, status: 'VOID' as const };
    });
  }

  // ── Payments ──────────────────────────────────────────────────────────

  async pay(input: SupplierPaymentInput, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const supplier = await this.lockSupplier(tx, input.supplierId);
      const bills = await this.lockBills(tx, input.billIds);
      for (const b of bills) {
        if (b.supplierId !== supplier.id) throw notFound('Bill');
        if (b.status === 'VOID' || b.status === 'PAID')
          throw refuse(
            'BILL_CLOSED',
            `Bill ${b.supplierBillNo} is ${b.status === 'VOID' ? 'void' : 'paid'}.`,
          );
      }
      const open = bills.map((b) =>
        billOpen(b.total.toString(), b.amountPaid.toString(), b.amountCredited.toString()),
      );
      const parts = allocateSupplierPayment(input.amount, open);
      const payment = await tx.supplierPayment.create({
        data: {
          supplierId: supplier.id,
          paidAt: dateOnly(input.paidAt),
          method: input.method,
          amount: input.amount,
          reference: input.reference,
          createdById: by.userId,
        },
      });
      for (const [i, b] of bills.entries()) {
        const part = parts[i]!;
        if (!part.greaterThan(0)) continue;
        await tx.supplierPaymentAllocation.create({
          data: { paymentId: payment.id, billId: b.id, amount: part.toFixed(2) },
        });
        const paid = money(b.amountPaid.toString()).plus(part);
        await tx.supplierBill.update({
          where: { id: b.id },
          data: {
            amountPaid: paid.toFixed(2),
            status: billState(b.total.toString(), paid, b.amountCredited.toString()),
          },
        });
      }
      await this.log(tx, by, 'SUPPLIER_PAID', 'SupplierPayment', payment.id, {
        supplier: supplier.name,
        amount: round2(input.amount).toFixed(2),
        method: METHOD_LABEL[input.method],
        bills: bills.map((b, i) => `${b.supplierBillNo}: ${parts[i]!.toFixed(2)}`),
      });
      return {
        id: payment.id,
        allocations: bills.map((b, i) => ({
          bill: b.supplierBillNo,
          amount: parts[i]!.toFixed(2),
        })),
      };
    });
  }

  /** One supplier's payments, newest first, and the total paid to them (every payment, no limit). */
  async supplierPayments(supplierId: string) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier) throw notFound('Supplier');
    const rows = await this.prisma.supplierPayment.findMany({
      where: { supplierId },
      include: {
        allocations: { include: { bill: true } },
        createdBy: { select: { fullName: true } },
      },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    });
    return {
      payments: rows.map((p) => ({
        id: p.id,
        date: day(p.paidAt),
        method: METHOD_LABEL[p.method],
        reference: p.reference,
        amount: s2(p.amount),
        bills: p.allocations.map((a) => a.bill.supplierBillNo),
        by: p.createdBy.fullName,
      })),
      totalPaid: sum(rows.map((p) => p.amount.toString())).toFixed(2),
    };
  }

  async payments(supplierId?: string) {
    const rows = await this.prisma.supplierPayment.findMany({
      where: supplierId ? { supplierId } : {},
      include: {
        supplier: true,
        allocations: { include: { bill: true } },
        createdBy: { select: { fullName: true } },
      },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    return rows.map((p) => ({
      id: p.id,
      date: day(p.paidAt),
      supplier: p.supplier.name,
      supplierId: p.supplierId,
      method: METHOD_LABEL[p.method],
      reference: p.reference,
      amount: s2(p.amount),
      bills: p.allocations.map((a) => a.bill.supplierBillNo),
      by: p.createdBy.fullName,
    }));
  }

  // ── Supplier returns ──────────────────────────────────────────────────

  /** What can go back to this supplier: its items in stock, damaged first, with the cost to credit. */
  async returnable(supplierId: string) {
    const levels = await this.prisma.stockLevel.findMany({
      where: {
        sku: { product: { supplierId } },
        OR: [{ onHand: { gt: 0 } }, { damaged: { gt: 0 } }],
      },
      include: { sku: { include: { product: true, variant: true, piece: true } }, location: true },
    });
    const ids = [...new Set(levels.map((l) => l.skuId))];
    // The latest cost this supplier charged (goods in), else the average cost.
    const costs = await this.prisma.$queryRaw<{ skuId: string; cost: string }[]>`
      SELECT DISTINCT ON (gl."skuId") gl."skuId", gl."unitCost"::text AS cost
      FROM "GoodsReceiptLine" gl JOIN "GoodsReceipt" g ON g.id = gl."receiptId"
      WHERE gl."skuId" = ANY(${ids}::uuid[]) AND g."supplierId" = ${supplierId}::uuid
      ORDER BY gl."skuId", g."receivedAt" DESC, g.number DESC`;
    const cost = new Map(costs.map((c) => [c.skuId, c.cost]));
    const rows = levels.flatMap((l) => {
      const base = {
        skuId: l.skuId,
        code: l.sku.code,
        item: itemName(l.sku),
        variant: l.sku.variant.name,
        locationId: l.locationId,
        location: l.location.name,
        unitCost: round2(cost.get(l.skuId) ?? l.sku.avgCost.toString()).toFixed(2),
      };
      return [
        ...(l.damaged > 0 ? [{ ...base, condition: 'DAMAGED' as const, quantity: l.damaged }] : []),
        ...(l.onHand > 0 ? [{ ...base, condition: 'SELLABLE' as const, quantity: l.onHand }] : []),
      ];
    });
    return rows.sort(
      (a, b) =>
        (a.condition === b.condition ? 0 : a.condition === 'DAMAGED' ? -1 : 1) ||
        a.item.localeCompare(b.item) ||
        a.code.localeCompare(b.code) ||
        a.location.localeCompare(b.location),
    );
  }

  async createReturn(input: SupplierReturnInput, by: AuthContext) {
    const gstPct = await this.orders.gstPct();
    return runInTransaction(this.prisma, async (tx) => {
      const supplier = await this.lockSupplier(tx, input.supplierId);
      const keys = input.lines.map((l) => `${l.skuId}|${l.locationId}|${l.condition}`);
      if (new Set(keys).size !== keys.length)
        throw refuse('DUPLICATE_LINE', 'Each item, place and condition once, please.');
      const t = purchaseTotals(input.lines, gstPct);
      const taxTotal = input.taxTotal ?? t.gst.toFixed(2);
      const credit = documentTotal(t.subtotal, taxTotal);

      const n = await nextNumber(tx, 'SUPPLIER_RETURN');
      const now = this.clock.now();
      const ret = await tx.supplierReturn.create({
        data: {
          number: n.number,
          supplierId: supplier.id,
          at: now,
          subtotal: t.subtotal.toFixed(2),
          taxTotal,
          creditAmount: credit.toFixed(2),
          note: input.note,
          createdById: by.userId,
          lines: {
            create: input.lines.map((l) => ({
              skuId: l.skuId,
              locationId: l.locationId,
              fromStatus: l.condition,
              quantity: l.quantity,
              unitCost: l.unitCost,
            })),
          },
        },
      });

      // Damaged units leave Damaged stock: close the waiting damaged items (oldest first).
      for (const l of input.lines.filter((x) => x.condition === 'DAMAGED')) {
        await this.closeDamaged(tx, l.skuId, l.locationId, l.quantity, n.label, by.userId, now);
      }
      await this.stock.apply(
        tx,
        input.lines.map((l) => ({
          skuId: l.skuId,
          locationId: l.locationId,
          status: l.condition,
          qty: -l.quantity,
          reason: 'SUPPLIER_RETURN' as const,
          unitCost: l.unitCost,
        })),
        {
          userId: by.userId,
          sourceType: 'SUPPLIER_RETURN',
          sourceId: ret.id,
          note: `${n.label} to ${supplier.name}`,
        },
      );

      // The credit goes on the chosen bill first, then the oldest open ones; the rest is kept.
      const open = await tx.supplierBill.findMany({
        where: { supplierId: supplier.id, status: { in: ['OPEN', 'PARTIALLY_PAID'] } },
        orderBy: [{ billDate: 'asc' }, { supplierBillNo: 'asc' }],
      });
      if (input.billId && !open.some((b) => b.id === input.billId))
        throw refuse('BILL_CLOSED', 'That bill is paid, void or not this supplier’s.');
      const ordered = [
        ...open.filter((b) => b.id === input.billId),
        ...open.filter((b) => b.id !== input.billId),
      ];
      const applied = await this.applyCredit(tx, ret.id, credit, ordered);
      const codes = new Map(
        (
          await tx.sku.findMany({
            where: { id: { in: input.lines.map((l) => l.skuId) } },
            select: { id: true, code: true },
          })
        ).map((x) => [x.id, x.code]),
      );
      await this.log(tx, by, 'SUPPLIER_RETURN', 'SupplierReturn', ret.id, {
        supplier: supplier.name,
        return: n.label,
        lines: input.lines.map(
          (l) =>
            `${l.quantity} × ${codes.get(l.skuId)} (${l.condition.toLowerCase()}) @ ${l.unitCost}`,
        ),
        credit: credit.toFixed(2),
        gst: taxTotal,
        appliedTo: applied.map((a) => `${a.bill}: ${a.amount}`),
      });
      return {
        id: ret.id,
        label: n.label,
        subtotal: t.subtotal.toFixed(2),
        taxTotal: money(taxTotal).toFixed(2),
        credit: credit.toFixed(2),
        applied,
        left: credit.minus(sum(applied.map((a) => a.amount))).toFixed(2),
      };
    });
  }

  async returns(supplierId?: string) {
    const rows = await this.prisma.supplierReturn.findMany({
      where: supplierId ? { supplierId } : {},
      include: {
        supplier: true,
        createdBy: { select: { fullName: true } },
        lines: { include: { sku: { include: { product: true, piece: true } }, location: true } },
        allocations: { include: { bill: true } },
      },
      orderBy: { number: 'desc' },
      take: 500,
    });
    return rows.map((r) => ({
      id: r.id,
      label: `SR-${r.number}`,
      date: day(r.at),
      supplier: r.supplier.name,
      items: r.lines.map(
        (l) =>
          `${l.quantity} × ${itemName(l.sku)} (${l.sku.code}, ${l.location.name}${l.fromStatus === 'DAMAGED' ? ', damaged' : ''})`,
      ),
      subtotal: s2(r.subtotal),
      taxTotal: s2(r.taxTotal),
      credit: s2(r.creditAmount),
      appliedTo: r.allocations.map((a) => `${a.bill.supplierBillNo}: ${s2(a.amount)}`),
      note: r.note,
      by: r.createdBy.fullName,
    }));
  }

  // ── Helpers ───────────────────────────────────────────────────────────

  private async closeDamaged(
    tx: Tx,
    skuId: string,
    locationId: string,
    quantity: number,
    label: string,
    userId: string,
    now: Date,
  ) {
    const items = await tx.damagedItem.findMany({
      where: { skuId, locationId, closedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    // Those the Owner already marked "return to supplier" go first.
    items.sort(
      (a, b) =>
        Number(b.decision === 'RETURN_TO_SUPPLIER') - Number(a.decision === 'RETURN_TO_SUPPLIER'),
    );
    let left = quantity;
    for (const item of items) {
      if (left === 0) break;
      const take = Math.min(left, item.quantity);
      const closed = {
        decision: 'RETURN_TO_SUPPLIER' as const,
        decidedAt: item.decidedAt ?? now,
        decidedById: item.decidedById ?? userId,
        closedAt: now,
        note: [item.note, `Returned to supplier (${label})`].filter(Boolean).join(' · '),
      };
      if (take === item.quantity) {
        await tx.damagedItem.update({ where: { id: item.id }, data: closed });
      } else {
        await tx.damagedItem.update({
          where: { id: item.id },
          data: { quantity: item.quantity - take },
        });
        await tx.damagedItem.create({
          data: {
            skuId,
            locationId,
            quantity: take,
            source: item.source,
            createdAt: item.createdAt,
            createdById: item.createdById,
            ...closed,
          },
        });
      }
      left -= take;
    }
  }

  /** Put a credit on bills in the order given; returns what went where. */
  private async applyCredit(
    tx: Tx,
    returnId: string,
    credit: ReturnType<typeof money>,
    bills: {
      id: string;
      supplierBillNo: string;
      total: { toString(): string };
      amountPaid: { toString(): string };
      amountCredited: { toString(): string };
    }[],
  ) {
    if (!credit.greaterThan(0)) return [];
    const open = bills.map((b) =>
      billOpen(b.total.toString(), b.amountPaid.toString(), b.amountCredited.toString()),
    );
    const { parts } = applySupplierCredit(credit, open);
    const applied: { bill: string; amount: string }[] = [];
    for (const [i, b] of bills.entries()) {
      const part = parts[i]!;
      if (!part.greaterThan(0)) continue;
      await tx.supplierCreditAllocation.create({
        data: { returnId, billId: b.id, amount: part.toFixed(2), at: this.clock.now() },
      });
      const credited = money(b.amountCredited.toString()).plus(part);
      await tx.supplierBill.update({
        where: { id: b.id },
        data: {
          amountCredited: credited.toFixed(2),
          status: billState(b.total.toString(), b.amountPaid.toString(), credited),
        },
      });
      applied.push({ bill: b.supplierBillNo, amount: part.toFixed(2) });
    }
    return applied;
  }

  /** Supplier credit not on any bill yet, applied to a new bill (oldest credit first). */
  private async useUnusedCredit(tx: Tx, supplierId: string, billId: string) {
    const returns = await tx.supplierReturn.findMany({
      where: { supplierId },
      orderBy: [{ at: 'asc' }, { number: 'asc' }],
      select: { id: true },
    });
    let used = money('0');
    for (const r of returns) {
      const left = await this.creditLeft(tx, r.id);
      if (!left.greaterThan(0)) continue;
      const bill = await tx.supplierBill.findUniqueOrThrow({ where: { id: billId } });
      if (bill.status === 'PAID') break;
      const applied = await this.applyCredit(tx, r.id, left, [bill]);
      used = used.plus(sum(applied.map((a) => a.amount)));
    }
    return used;
  }

  private async creditLeft(db: Tx | PrismaService, returnId: string) {
    const r = await db.supplierReturn.findUniqueOrThrow({
      where: { id: returnId },
      include: { allocations: true },
    });
    return money(r.creditAmount.toString()).minus(
      sum(r.allocations.map((a) => a.amount.toString())),
    );
  }

  private async lockSupplier(tx: Tx, id: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Supplier" WHERE id = ${id}::uuid FOR UPDATE`;
    if (rows.length === 0) throw notFound('Supplier');
    return tx.supplier.findUniqueOrThrow({ where: { id } });
  }

  /** Lock the bills and return them oldest first (the order a payment fills them). */
  private async lockBills(tx: Tx, ids: string[]) {
    const unique = [...new Set(ids)];
    await tx.$queryRaw`SELECT id FROM "SupplierBill" WHERE id = ANY(${unique}::uuid[]) ORDER BY id FOR UPDATE`;
    const bills = await tx.supplierBill.findMany({
      where: { id: { in: unique } },
      orderBy: [{ billDate: 'asc' }, { supplierBillNo: 'asc' }],
    });
    if (bills.length !== unique.length) throw notFound('Bill');
    return bills;
  }

  private async timeZone() {
    const s = await this.prisma.businessSettings.findUnique({ where: { id: 1 } });
    return s?.timeZone || DEFAULT_TIME_ZONE;
  }

  private log(
    db: Tx | PrismaService,
    by: AuthContext,
    action: string,
    entityType: string,
    entityId: string,
    details: object,
  ) {
    return this.activity.log(
      { action, userId: by.userId, workstationId: by.workstationId, entityType, entityId, details },
      db,
    );
  }
}
