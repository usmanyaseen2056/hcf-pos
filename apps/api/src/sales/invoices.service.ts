/**
 * Sales & Invoices: the list (with estimates and quotations), one invoice with its payments,
 * deliveries and history, and cancelling an order that has not been delivered (SRS 5.4):
 * Manager/Owner PIN, reason, a credit note for the whole invoice, reservations released, and the
 * advance refunded or kept as store credit. Nothing is deleted.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { creditNote, formatMoney, money, round2, roundToNickel, columnDay } from '@hcf/core';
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
import { invoiceServices, serviceCreditLines } from './services.service.js';

export const CancelSchema = z.object({
  reason: z.enum(['Customer changed mind', 'Item not available', 'Price disagreement', 'Other']),
  note: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .transform((v) => v || null),
  /** What happens to money already paid. */
  advance: z.enum(['REFUND', 'STORE_CREDIT']).default('STORE_CREDIT'),
  refundMethod: z.enum(['CARD', 'ETRANSFER', 'CASH']).nullish(),
  approverId: z.uuid().nullish(),
  pin: z.string().max(10).nullish(),
});

/** "older": quotations and rough estimates from before 2026-12-11 (readable only). */
export type ListFilter =
  'all' | 'estimates' | 'older' | 'delivery' | 'balance' | 'completed' | 'cancelled';

const PAGE = 50;
const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);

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
      for (const i of invoices) {
        const owing = invoiceOwing(i);
        if (query.filter === 'balance' && (i.status === 'CANCELLED' || owing.isZero())) continue;
        const open = i.deliveries.filter((d) =>
          ['SCHEDULED', 'OUT_FOR_DELIVERY'].includes(d.status),
        );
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
    return { rows: page.slice(0, PAGE), hasMore: page.length > PAGE, page: query.page };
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
          orderBy: { lineNo: 'asc' },
          include: {
            components: { include: { sku: { include: { variant: true } } } },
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
      where: { creditNote: { invoiceId: id } },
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
    const payments = [
      ...i.allocations.map((a) => ({ p: a.payment, applied: a.amount.toFixed(2) })),
      ...pending.map((p) => ({ p, applied: null })),
    ].sort((a, b) => a.p.number - b.p.number);
    return {
      id: i.id,
      number: i.number,
      issuedAt: i.issuedAt.toISOString(),
      paymentDueDate: columnDay(i.paymentDueDate),
      status: i.status,
      servedBy: i.createdBy.fullName,
      workstation: i.workstation?.name ?? null,
      notes: i.notes,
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
      canCancel:
        i.status !== 'CANCELLED' &&
        i.lines.every((l) => l.components.every((c) => c.deliveredQty === 0)),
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
        include: { lines: { include: { components: true } }, creditNotes: true, customer: true },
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
      if (input.advance === 'REFUND' && i.amountPaid.greaterThan(0) && !input.refundMethod)
        throw refuse('REFUND_METHOD', 'Choose how the advance is refunded.');
      // Finance sale (client 2026-12-11, calculations §19): only the Owner's PIN may cancel it,
      // and the money paid stays as store credit — never cash, card, e-Transfer or finance.
      const finance = await tx.payment.count({
        where: { forInvoiceId: id, method: 'FINANCE', status: 'CONFIRMED' },
      });
      if (finance) {
        if (!(await this.approvals.isOwner(approvedBy)))
          throw new AppError(
            'FINANCE_NO_RETURNS',
            'Finance sale — no returns or cancelling. Only the Owner (PIN) can allow it, as store credit only.',
            HttpStatus.FORBIDDEN,
          );
        if (input.advance !== 'STORE_CREDIT')
          throw refuse(
            'FINANCE_STORE_CREDIT_ONLY',
            'Finance sale: the money paid can only become store credit.',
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
              refund: 'Store credit only',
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
      const num = await nextNumber(tx, 'CREDIT_NOTE');
      const paid = round2(i.amountPaid.toString());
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
            create: [
              ...components.map((c, k) => ({
                componentId: c.id,
                description: c.pieceName,
                quantity: c.quantity,
                amount: note.componentAmounts[k]!.toFixed(2),
                taxAmount: '0',
              })),
              ...(services ? serviceCreditLines(i, services.amount.toFixed(2)) : []),
              ...(note.deliveryRefund.greaterThan(0)
                ? [
                    {
                      description: 'Delivery charge',
                      quantity: 1,
                      amount: note.deliveryRefund.toFixed(2),
                      taxAmount: '0',
                    },
                  ]
                : []),
            ],
          },
        },
      });
      let cashRounding = round2('0');
      // Money already paid leaves the invoice: refunded, or kept as the customer's store credit.
      if (paid.greaterThan(0)) {
        if (input.advance === 'REFUND') {
          // Cash handed back is rounded to 5¢ like a return's, with the rounding kept apart (§4).
          cashRounding =
            input.refundMethod === 'CASH' ? roundToNickel(paid).minus(paid) : round2('0');
          await tx.refund.create({
            data: {
              customerId: i.customerId,
              creditNoteId: cn.id,
              method: input.refundMethod!,
              amount: paid.plus(cashRounding).toFixed(2),
              cashRounding: cashRounding.toFixed(2),
              processedById: by.userId,
            },
          });
        } else {
          await tx.storeCreditTransaction.create({
            data: {
              customerId: i.customerId,
              amount: paid.toFixed(2),
              source: 'CREDIT_NOTE',
              sourceId: cn.id,
              note: `Advance from cancelled invoice #${i.number}`,
            },
          });
        }
      }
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
            ...(paid.greaterThan(0)
              ? {
                  advance:
                    input.advance === 'REFUND'
                      ? `${paid.plus(cashRounding).toFixed(2)} refunded (${methodLabel(input.refundMethod!)})`
                      : `${paid.toFixed(2)} kept as store credit`,
                }
              : {}),
          },
        },
        tx,
      );
      return { creditNote: num.label, total: note.total.toFixed(2) };
    });
  }
}
