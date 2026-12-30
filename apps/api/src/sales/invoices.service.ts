/**
 * Sales & Invoices: the list (with estimates and quotations), one invoice with its payments,
 * deliveries and history, and cancelling an order that has not been delivered (SRS 5.4):
 * Manager/Owner PIN, reason, a credit note for the whole invoice, reservations released, and the
 * money paid back the way it was paid, the rest as store credit (calculations §21). Nothing is deleted.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  cancelRefund,
  columnDay,
  creditNote,
  creditNoteRowTax,
  formatMoney,
  money,
  round2,
  type PaymentMethod,
} from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from '../common/clock.js';
import { nextNumber } from '../db/document-numbers.js';
import { runInTransaction } from '../db/transaction.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { customerName, invoiceOwing, methodLabel } from './customers.service.js';
import { DeliveriesService, STATUS_LABEL } from './deliveries.service.js';
import { quoteLabel, quoteName } from './doc-labels.js';
import { serviceDetail } from './sales.service.js';
import { isFinanceLocked } from './finance-lock.js';
import { editCounts, orderChain, orderHistory } from './order-chain.js';
import { invoiceServices, serviceCreditLines } from './services.service.js';
import { LIVE } from './invoice-version.js';

export const CancelSchema = z.object({
  reason: z.enum(['Customer changed mind', 'Item not available', 'Price disagreement', 'Other']),
  note: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .transform((v) => v || null),
  /**
   * Money already paid (calculations §21): REFUND = back the way it was paid, the rest as store
   * credit; STORE_CREDIT = all of it as store credit (the Owner's choice).
   */
  advance: z.enum(['REFUND', 'STORE_CREDIT']).default('REFUND'),
  /** "Paid" as the screen showed it with the split: refused when a payment changed it since. */
  paidShown: z
    .string()
    .regex(/^\d{1,10}\.\d{2}$/)
    .nullish(),
  approverId: z.uuid().nullish(),
  pin: z.string().max(10).nullish(),
});

/** "older": quotations and rough estimates from before 2026-12-11 (readable only). */
export type ListFilter =
  'all' | 'estimates' | 'older' | 'delivery' | 'balance' | 'completed' | 'cancelled';

const PAGE = 50;
const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);

type PaidOn = {
  amount: { toString(): string };
  payment: { method: PaymentMethod; status: string };
};

/** calculations §21 for the confirmed payments of an invoice. */
const refundOf = (allocations: PaidOn[], allToStoreCredit = false) =>
  cancelRefund({
    payments: allocations
      .filter((a) => a.payment.status === 'CONFIRMED')
      .map((a) => ({ method: a.payment.method, amount: a.amount.toString() })),
    allToStoreCredit,
  });

const splitOut = (s: ReturnType<typeof cancelRefund>) => ({
  refunds: s.refunds.map((r) => ({
    method: r.method,
    label: methodLabel(r.method),
    paid: r.paid.toFixed(2),
    cashRounding: r.cashRounding.toFixed(2),
    refund: r.refund.toFixed(2),
  })),
  storeCredit: s.storeCredit.toFixed(2),
});

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly approvals: ApprovalsService,
    private readonly deliveries: DeliveriesService,
    private readonly clock: Clock,
  ) {}

  /** Sales & Invoices list: newest first, 50 per page, searchable by number, customer or phone. */
  async list(query: { search?: string; filter: ListFilter; page: number }) {
    const q = query.search?.trim() ?? '';
    const num = /^[#a-z-]*?(\d+)$/i.exec(q)?.[1];
    const customerWhere: Prisma.CustomerWhereInput | undefined = q
      ? {
          OR: [
            { firstName: { contains: q, mode: 'insensitive' } },
            { lastName: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q } },
          ],
        }
      : undefined;
    const rows: {
      kind: 'INVOICE' | 'QUOTATION' | 'ESTIMATE';
      id: string;
      label: string;
      at: string;
      customer: string;
      total: string;
      balance: string | null;
      delivery: string;
      status: string;
      /** Edit order (owner 2026-12-29): the order was edited N times ("edited ×N"). */
      editedTimes?: number;
      /** §25: revised by Edit order N times, same number ("revised ×N"). */
      revisionNo?: number;
    }[] = [];
    const skip = (query.page - 1) * PAGE;
    const wantInvoices = !['estimates', 'older'].includes(query.filter);
    if (wantInvoices) {
      const where: Prisma.InvoiceWhereInput = {
        ...(q
          ? {
              OR: [
                ...(num ? [{ number: Number(num) }] : []),
                ...(customerWhere ? [{ customer: customerWhere }] : []),
              ],
            }
          : {}),
        ...(query.filter === 'cancelled' ? { status: 'CANCELLED' } : {}),
        ...(query.filter === 'completed' ? { status: 'COMPLETED' } : {}),
        ...(query.filter === 'delivery'
          ? { status: { in: ['ISSUED', 'PARTIALLY_FULFILLED'] } }
          : {}),
      };
      const invoices = await this.prisma.invoice.findMany({
        where,
        include: { customer: true, deliveries: true },
        orderBy: { number: 'desc' },
        skip: query.filter === 'balance' ? 0 : skip,
        take: query.filter === 'balance' ? 2000 : PAGE + 1,
      });
      // An edited order's pieces on a delivery of another invoice of the order (owner 2026-12-29).
      const sharedItems = await this.prisma.deliveryItem.findMany({
        where: {
          component: { line: { invoiceId: { in: invoices.map((x) => x.id) } } },
          delivery: { status: { in: ['SCHEDULED', 'OUT_FOR_DELIVERY'] } },
        },
        select: {
          delivery: true,
          component: { select: { line: { select: { invoiceId: true } } } },
        },
      });
      for (const i of invoices) {
        const owing = invoiceOwing(i);
        if (query.filter === 'balance' && (i.status === 'CANCELLED' || owing.isZero())) continue;
        const open = [
          ...i.deliveries,
          ...sharedItems
            .filter((x) => x.component.line.invoiceId === i.id && x.delivery.invoiceId !== i.id)
            .map((x) => x.delivery),
        ].filter((d) => ['SCHEDULED', 'OUT_FOR_DELIVERY'].includes(d.status));
        const next = open.sort(
          (a, b) => (a.scheduledDate?.getTime() ?? 0) - (b.scheduledDate?.getTime() ?? 0),
        )[0];
        rows.push({
          kind: 'INVOICE',
          id: i.id,
          label: `Invoice #${i.number}`,
          at: i.issuedAt.toISOString(),
          customer: customerName(i.customer),
          total: i.total.toFixed(2),
          balance: i.status === 'CANCELLED' ? null : owing.toFixed(2),
          delivery: next
            ? `${next.type === 'PICKUP' ? 'Pickup' : 'Delivery'} ${columnDay(next.scheduledDate) ?? '(no date)'}`
            : i.status === 'COMPLETED'
              ? 'Done'
              : '—',
          status:
            i.status === 'CANCELLED'
              ? 'Cancelled'
              : i.status === 'COMPLETED'
                ? owing.isZero()
                  ? 'Completed'
                  : 'Delivered · balance due'
                : i.status === 'PARTIALLY_FULFILLED'
                  ? 'Partly delivered'
                  : owing.isZero()
                    ? 'Paid · waiting'
                    : 'Open',
          ...(i.revisionNo > 0 ? { revisionNo: i.revisionNo } : {}),
        });
      }
    }
    if (['all', 'estimates', 'older'].includes(query.filter)) {
      // Estimates (E-…, client 2026-12-11) and the older quotations (Q-…) share this table.
      const quotes = await this.prisma.quotation.findMany({
        where: {
          ...(query.filter === 'estimates' ? { kind: 'ESTIMATE' as const } : {}),
          ...(query.filter === 'older' ? { kind: 'QUOTATION' as const } : {}),
          ...(q
            ? {
                OR: [
                  ...(num ? [{ number: Number(num) }] : []),
                  ...(customerWhere ? [{ customer: customerWhere }] : []),
                ],
              }
            : {}),
        },
        include: { customer: true },
        orderBy: { issuedAt: 'desc' },
        skip: query.filter === 'estimates' ? skip : 0,
        take: PAGE + 1,
      });
      for (const x of quotes)
        rows.push({
          kind: 'QUOTATION',
          id: x.id,
          label: `${quoteName(x)} ${quoteLabel(x)}`,
          at: x.issuedAt.toISOString(),
          customer: customerName(x.customer),
          total: x.total.toFixed(2),
          balance: null,
          delivery: `Valid until ${columnDay(x.validUntil)}`,
          status: x.status.charAt(0) + x.status.slice(1).toLowerCase(),
        });
    }
    if (['all', 'older'].includes(query.filter)) {
      // Rough estimates from before 2026-12-11 (price not fixed), readable only.
      const estimates = await this.prisma.estimate.findMany({
        where: q
          ? {
              OR: [
                ...(num ? [{ number: Number(num) }] : []),
                ...(customerWhere ? [{ customer: customerWhere }] : []),
              ],
            }
          : {},
        include: { customer: true },
        orderBy: { number: 'desc' },
        skip: 0,
        take: PAGE + 1,
      });
      for (const e of estimates)
        rows.push({
          kind: 'ESTIMATE',
          id: e.id,
          label: `Old estimate E-${e.number}`,
          at: e.issuedAt.toISOString(),
          customer: e.customer ? customerName(e.customer) : '—',
          total: `≈ ${e.estTotal.toFixed(2)}`,
          balance: null,
          delivery: '—',
          status: e.status.charAt(0) + e.status.slice(1).toLowerCase(),
        });
    }
    rows.sort((a, b) => b.at.localeCompare(a.at));
    const page =
      query.filter === 'balance' ? rows.slice(skip, skip + PAGE + 1) : rows.slice(0, PAGE + 1);
    const shown = page.slice(0, PAGE);
    const edited = await editCounts(
      this.prisma,
      shown.filter((r) => r.kind === 'INVOICE').map((r) => r.id),
    );
    return {
      rows: shown.map((r) => (edited.has(r.id) ? { ...r, editedTimes: edited.get(r.id) } : r)),
      hasMore: page.length > PAGE,
      page: query.page,
    };
  }

  /** One invoice: lines with their pieces, payments, deliveries, credit notes and history. */
  async detail(id: string, viewer: AuthContext) {
    const i = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        customer: { include: { addresses: true } },
        createdBy: { select: { fullName: true } },
        workstation: { select: { name: true } },
        lines: {
          where: LIVE,
          orderBy: { lineNo: 'asc' },
          include: {
            components: { where: LIVE, include: { sku: { include: { variant: true } } } },
            approvedBy: { select: { fullName: true } },
          },
        },
        allocations: {
          include: {
            payment: {
              include: {
                receivedBy: { select: { fullName: true } },
                financeCompany: { select: { name: true } },
              },
            },
          },
        },
        creditNotes: true,
        deliveries: { include: { deliveryPerson: true, items: true }, orderBy: { number: 'asc' } },
        expenses: { where: { voidedAt: null }, include: { category: true } },
        quotation: { select: { id: true, number: true, kind: true } },
      },
    });
    if (!i) throw new AppError('NOT_FOUND', 'Invoice not found.', HttpStatus.NOT_FOUND);
    // An edited order's pieces may ride on a delivery of another invoice of the order
    // (owner 2026-12-29): it is listed here too, with only this invoice's pieces counted.
    const shared = await this.prisma.delivery.findMany({
      where: {
        invoiceId: { not: id },
        items: { some: { component: { line: { invoiceId: id } } } },
      },
      include: {
        deliveryPerson: true,
        items: { where: { component: { line: { invoiceId: id } } } },
      },
      orderBy: { number: 'asc' },
    });
    i.deliveries = [...i.deliveries, ...shared].sort((a, b) => a.number - b.number);
    const pending = await this.prisma.payment.findMany({
      where: { forInvoiceId: id, status: { in: ['PENDING_VERIFICATION', 'VOID'] } },
      include: {
        receivedBy: { select: { fullName: true } },
        financeCompany: { select: { name: true } },
      },
    });
    const history = await this.prisma.activityLog.findMany({
      where: {
        OR: [
          { entityId: id },
          {
            entityId: {
              in: [...i.allocations.map((a) => a.paymentId), ...pending.map((p) => p.id)],
            },
          },
          { entityId: { in: i.deliveries.map((d) => d.id) } },
        ],
      },
      include: { user: { select: { fullName: true } }, workstation: { select: { name: true } } },
      orderBy: { id: 'asc' },
    });
    // "approved by Maria S." on the history: approver ids in the log → names.
    const approverIds = [
      ...new Set(
        history
          .map((h) => (h.details as Record<string, unknown> | null)?.approvedBy)
          .filter((v): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)),
      ),
    ];
    const approvers = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: approverIds } },
          select: { id: true, fullName: true },
        })
      ).map((u) => [u.id, u.fullName]),
    );
    // Refunds (cancellations and returns) as their own lines, right after the line of their
    // credit note, and in the payment summary (owner testing B5).
    const refunds = await this.prisma.refund.findMany({
      // …and money back on an invoice revision (§25).
      where: { OR: [{ creditNote: { invoiceId: id } }, { invoiceRevision: { invoiceId: id } }] },
      include: { creditNote: true, processedBy: { select: { fullName: true } } },
      orderBy: { at: 'asc' },
    });
    type HistoryItem = {
      at: string;
      action: string;
      by: string | null;
      workstation: string | null;
      approvedBy: string | null;
      details: unknown;
    };
    const items: HistoryItem[] = history.map((h) => {
      const d = h.details as Record<string, unknown> | null;
      return {
        at: h.at.toISOString(),
        action: h.action,
        by: h.user?.fullName ?? null,
        workstation: h.workstation?.name ?? null,
        approvedBy:
          typeof d?.approvedBy === 'string' ? (approvers.get(d.approvedBy) ?? null) : null,
        details: h.details,
      };
    });
    for (const r of refunds) {
      const cn = r.creditNote ? `CN-${r.creditNote.number}` : null;
      const at = items.findIndex(
        (h) => cn && (h.details as Record<string, unknown> | null)?.creditNote === cn,
      );
      const line: HistoryItem = {
        at: at >= 0 ? items[at]!.at : r.at.toISOString(),
        action: 'REFUND_GIVEN',
        by: r.processedBy.fullName,
        workstation: at >= 0 ? items[at]!.workstation : null,
        approvedBy: null,
        details: {
          refund: `${formatMoney(r.amount.toFixed(2))} to ${methodLabel(r.method).toLowerCase()}`,
          ...(cn ? { creditNote: cn } : {}),
        },
      };
      if (at >= 0) items.splice(at + 1, 0, line);
      else items.push(line);
    }
    const seeCost = viewer.permissions.has('SEE_COST_PROFIT');
    const owing = invoiceOwing(i);
    const canCancel =
      i.status !== 'CANCELLED' &&
      i.creditNotes.length === 0 && // refused by the server then ("cancel it from Returns")
      i.lines.every((l) => l.components.every((c) => c.deliveredQty === 0));
    // Client 2026-12-28: some pieces not delivered yet can be cancelled on a credit note.
    // Units out for delivery cannot be cancelled; units on a scheduled delivery can (owner 2026-12-28).
    const outForDelivery = (componentId: string) =>
      i.deliveries
        .filter((d) => d.status === 'OUT_FOR_DELIVERY')
        .flatMap((d) => d.items)
        .filter((x) => x.componentId === componentId)
        .reduce((t, x) => t + x.quantity, 0);
    const canCancelPieces =
      i.status !== 'CANCELLED' &&
      i.lines.some((l) =>
        l.components.some(
          (c) => c.quantity - c.deliveredQty - c.cancelledQty - outForDelivery(c.id) > 0,
        ),
      );
    // Edit order (client 2026-12-29): the whole order (every invoice of it) — anything still to come?
    const chain = await orderChain(this.prisma, i.id);
    const openInOrder =
      i.status !== 'CANCELLED' &&
      (canCancelPieces ||
        (
          await this.prisma.invoiceLineComponent.findMany({
            where: {
              ...LIVE,
              line: {
                ...LIVE,
                invoiceId: { in: chain.ids.filter((x) => x !== i.id) },
                invoice: { status: { not: 'CANCELLED' } },
              },
            },
            include: { deliveryItems: { include: { delivery: true } } },
          })
        ).some(
          (c) =>
            c.quantity -
              c.deliveredQty -
              c.cancelledQty -
              c.deliveryItems
                .filter((d) => d.delivery.status === 'OUT_FOR_DELIVERY')
                .reduce((t, d) => t + d.quantity, 0) >
            0,
        ));
    // §25: every version of a revised invoice (0 = as issued), the current one last.
    const revisionRows = await this.prisma.invoiceRevision.findMany({
      where: { invoiceId: id },
      orderBy: { revisionNo: 'asc' },
      include: {
        createdBy: { select: { fullName: true } },
        approvedBy: { select: { fullName: true } },
      },
    });
    const revisions = revisionRows.length
      ? [
          {
            revisionNo: 0,
            at: i.issuedAt.toISOString(),
            total: revisionRows[0]!.previousTotal.toFixed(2),
            superseded: true,
            /** The revision that replaced this version: its print is /documents/invoice-version/<id>. */
            documentId: revisionRows[0]!.id as string | null,
            reason: null as string | null,
            changes: [] as string[],
            by: null as string | null,
            approvedBy: null as string | null,
          },
          ...revisionRows.map((r) => ({
            revisionNo: r.revisionNo,
            at: r.at.toISOString(),
            total: r.newTotal.toFixed(2),
            superseded: r.revisionNo < i.revisionNo,
            documentId: revisionRows.find((x) => x.revisionNo === r.revisionNo + 1)?.id ?? null,
            reason: r.note ? `${r.reason} — ${r.note}` : r.reason,
            changes: Array.isArray(r.changes) ? (r.changes as string[]) : [],
            by: r.createdBy.fullName,
            approvedBy: r.approvedBy.fullName,
          })),
        ]
      : [];
    const payments = [
      ...i.allocations.map((a) => ({ p: a.payment, applied: a.amount.toFixed(2) })),
      ...pending.map((p) => ({ p, applied: null })),
    ].sort((a, b) => a.p.number - b.p.number);
    return {
      id: i.id,
      number: i.number,
      issuedAt: i.issuedAt.toISOString(),
      revisionNo: i.revisionNo,
      revisedAt: i.revisedAt?.toISOString() ?? null,
      revisions,
      paymentDueDate: columnDay(i.paymentDueDate),
      status: i.status,
      servedBy: i.createdBy.fullName,
      workstation: i.workstation?.name ?? null,
      notes: i.notes,
      invoiceNote: i.invoiceNote,
      quotation: i.quotation
        ? { id: i.quotation.id, label: `${quoteName(i.quotation)} ${quoteLabel(i.quotation)}` }
        : null,
      customer: {
        id: i.customer.id,
        name: customerName(i.customer),
        phone: i.customer.phone,
        email: i.customer.email,
        type: i.customer.type,
        addresses: i.customer.addresses.map((a) => ({
          id: a.id,
          isDefault: a.isDefault,
          text: [a.line1, a.line2, `${a.city}, ${a.province} ${a.postalCode}`]
            .filter(Boolean)
            .join(', '),
        })),
      },
      lines: i.lines.map((l) => ({
        lineNo: l.lineNo,
        kind: l.lineType,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice.toFixed(2),
        discountAmount: l.discountAmount.toFixed(2),
        discountLabel:
          l.discountType === 'PERCENT'
            ? `${money(l.discountValue!.toString()).toString()}% off`
            : l.discountType === 'AMOUNT'
              ? `${l.discountValue!.toFixed(2)} off`
              : null,
        lineTotal: l.lineTotal.toFixed(2),
        fulfilment: l.fulfilment,
        /** SERVICE: its note and "No GST". */
        note: serviceDetail(l) || null,
        approvedBy: l.approvedBy?.fullName ?? null,
        components: l.components.map((c) => ({
          id: c.id,
          pieceName: c.pieceName,
          code: c.sku.code,
          colour: c.sku.variant.name,
          quantity: c.quantity,
          deliveredQty: c.deliveredQty,
          returnedQty: c.returnedQty,
          cancelledQty: c.cancelledQty,
          allocatedAmount: c.allocatedAmount.toFixed(2),
          ...(seeCost ? { unitCost: c.unitCost.toFixed(2) } : {}),
        })),
      })),
      totals: {
        itemsTotal: i.itemsTotal.toFixed(2),
        discountTotal: i.discountTotal.toFixed(2),
        deliveryCharge: i.deliveryCharge.toFixed(2),
        subtotal: i.subtotal.toFixed(2),
        taxRatePct: money(i.taxRatePct.toString()).toString(),
        taxTotal: i.taxTotal.toFixed(2),
        total: i.total.toFixed(2),
        amountPaid: i.amountPaid.toFixed(2),
        amountCredited: i.amountCredited.toFixed(2),
        balance: i.status === 'CANCELLED' ? '0.00' : owing.toFixed(2),
        pending: round2(
          pending
            .filter((p) => p.status === 'PENDING_VERIFICATION')
            .reduce((t, p) => t.plus(p.amount.toString()), money('0')),
        ).toFixed(2),
      },
      payments: payments.map(({ p, applied }) => ({
        id: p.id,
        receipt: `R-${p.number}`,
        at: p.receivedAt.toISOString(),
        method: methodLabel(p.method),
        methodCode: p.method,
        financeCompany: p.financeCompany?.name ?? null,
        amount: p.amount.toFixed(2),
        applied,
        reference: p.reference,
        status: p.status,
        cashRounding: p.cashRounding.toFixed(2),
        receivedBy: p.receivedBy.fullName,
      })),
      creditNotes: i.creditNotes.map((c) => ({
        id: c.id,
        label: `CN-${c.number}`,
        reason: c.reason,
        total: c.total.toFixed(2),
        at: c.issuedAt.toISOString(),
      })),
      deliveries: i.deliveries.map((d) => ({
        id: d.id,
        label: `DN-${d.number}`,
        type: d.type,
        status: d.status,
        statusLabel:
          d.type === 'PICKUP' && d.status === 'DONE' ? 'Picked up' : STATUS_LABEL[d.status],
        date: columnDay(d.scheduledDate),
        window: d.windowStart ? `${d.windowStart}–${d.windowEnd ?? ''}` : null,
        address: d.addressText,
        deliveryPerson: d.deliveryPerson
          ? `${d.deliveryPerson.name} (${d.deliveryPerson.kind === 'IN_HOUSE' ? 'in-house' : 'company'})`
          : null,
        driverPay: d.driverPay?.toFixed(2) ?? null,
        items: d.items.length,
      })),
      expenses: i.expenses.map((e) => ({
        id: e.id,
        category: e.category.name,
        amount: e.amountTotal.toFixed(2),
        note: e.note,
      })),
      history: items,
      refunds: refunds.map((r) => ({
        at: r.at.toISOString(),
        method: methodLabel(r.method),
        amount: r.amount.toFixed(2),
        creditNote: r.creditNote ? `CN-${r.creditNote.number}` : null,
      })),
      canCancel,
      canCancelPieces,
      canEditOrder: openInOrder,
      orderHistory: await orderHistory(this.prisma, i.id),
      /** Shown before confirming "Cancel order": where the money paid would go (§21). */
      cancelRefund: canCancel ? splitOut(refundOf(i.allocations)) : null,
    };
  }

  async cancel(id: string, input: z.output<typeof CancelSchema>, by: AuthContext) {
    const invoice = await this.prisma.invoice.findUnique({ where: { id } });
    if (!invoice) throw new AppError('NOT_FOUND', 'Invoice not found.', HttpStatus.NOT_FOUND);
    const approvedBy = await this.approvals.verifyPin(
      input,
      'APPROVE_DISCOUNT',
      'CANCEL_ORDER',
      { invoice: invoice.number },
      by,
    );
    return runInTransaction(this.prisma, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id}::uuid FOR UPDATE`;
      const i = await tx.invoice.findUniqueOrThrow({
        where: { id },
        include: {
          lines: { where: LIVE, include: { components: { where: LIVE } } },
          creditNotes: true,
          customer: true,
          allocations: { include: { payment: { select: { method: true, status: true } } } },
        },
      });
      if (i.status === 'CANCELLED')
        throw refuse('ALREADY_CANCELLED', `Invoice #${i.number} is already cancelled.`);
      const components = i.lines.flatMap((l) => l.components);
      if (components.some((c) => c.deliveredQty > 0))
        throw refuse(
          'ALREADY_DELIVERED',
          'Some items were already delivered: use Return / Exchange for them instead of cancelling.',
        );
      if (i.creditNotes.length)
        throw refuse(
          'HAS_CREDIT_NOTES',
          'This invoice already has a credit note; cancel it from Returns.',
        );
      const pending = await tx.payment.count({
        where: { forInvoiceId: id, status: 'PENDING_VERIFICATION' },
      });
      if (pending)
        throw refuse(
          'PENDING_PAYMENT',
          'An e-Transfer for this invoice is still pending: confirm it or mark it not received first.',
        );
      const paid = round2(i.amountPaid.toString());
      if (input.paidShown && !money(input.paidShown).equals(paid))
        throw refuse(
          'PAYMENTS_CHANGED',
          `The payments on this invoice changed: ${formatMoney(paid)} is paid now. Check the refund again.`,
        );
      // §21: back the way it was paid (cash to 5¢), the rest as store credit; a Finance sale: all of
      // it as store credit.
      // A Finance sale, also one paid with a Finance sale's value (owner 2026-12-29, Q5).
      const finance = await isFinanceLocked(tx, id);
      const normal = refundOf(i.allocations, finance);
      const allToStoreCredit = input.advance === 'STORE_CREDIT';
      if (allToStoreCredit && normal.refunds.length && !(await this.approvals.isOwner(approvedBy)))
        throw new AppError(
          'OWNER_ONLY_STORE_CREDIT',
          'Only the Owner (PIN) may keep all the money as store credit. Otherwise it goes back the way it was paid.',
          HttpStatus.FORBIDDEN,
        );
      const split = allToStoreCredit ? refundOf(i.allocations, true) : normal;
      const settled = split.refunds.reduce((t, r) => t.plus(r.paid), split.storeCredit);
      if (!settled.equals(paid))
        throw new Error(
          `Invoice ${i.number}: payments ${settled.toFixed(2)} ≠ paid ${paid.toFixed(2)}`,
        );
      const splitText = [
        ...split.refunds.map(
          (r) =>
            `${methodLabel(r.method)} ${r.refund.toFixed(2)}${r.cashRounding.isZero() ? '' : ` (cash rounding ${r.cashRounding.toFixed(2)})`}`,
        ),
        ...(split.storeCredit.greaterThan(0)
          ? [`Store credit ${split.storeCredit.toFixed(2)}`]
          : []),
      ].join(' · ');
      // Finance sale (client 2026-12-11, calculations §19): only the Owner's PIN may cancel it, and
      // everything paid (also by card or cash) becomes store credit, as for returns (§21).
      if (finance) {
        if (!(await this.approvals.isOwner(approvedBy)))
          throw new AppError(
            'FINANCE_NO_RETURNS',
            'Finance sale — only the Owner (PIN) can cancel it, and all the money paid becomes store credit.',
            HttpStatus.FORBIDDEN,
          );
        await this.activity.log(
          {
            action: 'FINANCE_RETURN_ALLOWED',
            userId: by.userId,
            workstationId: by.workstationId,
            entityType: 'Invoice',
            entityId: i.id,
            details: {
              invoice: i.number,
              kind: 'CANCEL',
              approvedBy:
                (await tx.user.findUnique({ where: { id: approvedBy } }))?.fullName ?? approvedBy,
              refund: splitText,
            },
          },
          tx,
        );
      }

      // calculations §7: every piece comes back and the delivery charge is refunded → the credit
      // note equals the invoice (last-return rule: GST = the invoice's GST).
      const services = invoiceServices(i);
      const note = creditNote({
        invoice: {
          taxRatePct: i.taxRatePct.toString(),
          taxTotal: i.taxTotal.toFixed(2),
          deliveryCharge: i.deliveryCharge.toFixed(2),
          ...(services ? { services } : {}),
        },
        components: components.map((c) => ({
          allocatedAmount: c.allocatedAmount.toFixed(2),
          quantity: c.quantity,
          returnedQuantity: c.returnedQty,
          refundedAmount: '0',
          returnQuantity: c.quantity - c.returnedQty,
        })),
        taxAlreadyCredited: '0',
        deliveryAlreadyRefunded: false,
        refundDelivery: true,
        refundServices: true,
      });
      const rows = [
        ...components.map((c, k) => ({
          componentId: c.id,
          description: c.pieceName,
          quantity: c.quantity,
          amount: note.componentAmounts[k]!.toFixed(2),
          taxable: true,
        })),
        ...(services ? serviceCreditLines(i, services.amount.toFixed(2)) : []),
        ...(note.deliveryRefund.greaterThan(0)
          ? [
              {
                description: 'Delivery charge',
                quantity: 1,
                amount: note.deliveryRefund.toFixed(2),
                taxable: true,
              },
            ]
          : []),
      ];
      // GST is worked out once for the note; each row keeps its share (§7: they add up exactly).
      const rowTax = creditNoteRowTax(rows, note.taxTotal);
      const num = await nextNumber(tx, 'CREDIT_NOTE');
      const cn = await tx.creditNote.create({
        data: {
          number: num.number,
          invoiceId: i.id,
          reason: 'CANCELLATION',
          note: [input.reason, input.note].filter(Boolean).join(' — '),
          subtotal: note.subtotal.toFixed(2),
          taxTotal: note.taxTotal.toFixed(2),
          total: note.total.toFixed(2),
          createdById: by.userId,
          approvedById: approvedBy,
          lines: {
            create: rows.map(({ taxable: _, ...r }, n) => ({
              ...r,
              taxAmount: rowTax[n]!.toFixed(2),
            })),
          },
        },
      });
      // Money already paid leaves the invoice: handed back, and / or kept as store credit (§21).
      for (const r of split.refunds)
        await tx.refund.create({
          data: {
            customerId: i.customerId,
            creditNoteId: cn.id,
            method: r.method,
            amount: r.refund.toFixed(2),
            cashRounding: r.cashRounding.toFixed(2),
            processedById: by.userId,
          },
        });
      if (split.storeCredit.greaterThan(0))
        await tx.storeCreditTransaction.create({
          data: {
            customerId: i.customerId,
            amount: split.storeCredit.toFixed(2),
            source: 'CREDIT_NOTE',
            sourceId: cn.id,
            note: `Advance from cancelled invoice #${i.number}`,
          },
        });
      await tx.invoice.update({
        where: { id: i.id },
        data: { status: 'CANCELLED', amountPaid: '0', amountCredited: note.total.toFixed(2) },
      });
      await tx.stockReservation.updateMany({
        where: { componentId: { in: components.map((c) => c.id) }, status: 'ACTIVE' },
        data: { status: 'RELEASED', closedAt: this.clock.now() },
      });
      await this.deliveries.cancelOpen(tx, i.id, by);
      await this.activity.log(
        {
          action: 'ORDER_CANCELLED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Invoice',
          entityId: i.id,
          details: {
            invoice: i.number,
            creditNote: num.label,
            reason: input.reason,
            ...(input.note ? { note: input.note } : {}),
            approvedBy,
            // What was paid and where it went (each refund also has its own line in the history).
            ...(paid.greaterThan(0)
              ? {
                  advance: splitText,
                  ...(split.storeCredit.greaterThan(0)
                    ? { storeCredit: split.storeCredit.toFixed(2) }
                    : {}),
                  ...(allToStoreCredit && normal.refunds.length
                    ? { ownerChose: 'All to store credit' }
                    : {}),
                }
              : {}),
          },
        },
        tx,
      );
      return {
        creditNote: num.label,
        total: note.total.toFixed(2),
        refunds: splitOut(split).refunds,
        storeCredit: split.storeCredit.toFixed(2),
      };
    });
  }
}
