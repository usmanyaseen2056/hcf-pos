/** Loads a document's data, fills its template and renders the PDF (US Letter or 80 mm). */
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  creditNoteRowTax,
  formatMoney,
  money,
  purchaseTotals,
  round2,
  sum,
  taxRateOn,
  DEFAULT_TIME_ZONE,
  columnDay,
  localParts,
  shopDate,
  shopDateTime,
} from '@hcf/core';
import { AppError } from '../../common/app-error.js';
import { Clock } from '../../common/clock.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SettingsService } from '../../settings/settings.service.js';
import { serviceDetail } from '../sales.service.js';
import { serviceRowsForPrint } from '../services.service.js';
import { quoteLabel, quoteName } from '../doc-labels.js';
import { addressText, customerName, invoiceOwing, methodLabel } from '../customers.service.js';
import { editChanges, orderInvoiceIds } from '../order-chain.js';
import { PdfService } from './pdf.service.js';
import {
  creditNoteHtml,
  deliveryNoteHtml,
  estimateHtml,
  invoiceHtml,
  purchaseOrderHtml,
  quotationHtml,
  receiptHtml,
  refundReceiptHtml,
  thermalHtml,
  type Business,
  type DocLine,
  type ItemRow,
} from './templates.js';
import { requireBusiness } from '../../settings/require-business.js';
import { LIVE, type InvoiceVersion } from '../invoice-version.js';
import { Prisma } from '../../generated/prisma/client.js';

export type DocumentKind =
  | 'invoice'
  | 'invoice-version'
  | 'refund'
  | 'receipt'
  | 'thermal'
  | 'estimate'
  | 'quotation'
  | 'delivery-note'
  | 'credit-note'
  | 'purchase-order';

const notFound = (what: string) =>
  new AppError('NOT_FOUND', `${what} not found.`, HttpStatus.NOT_FOUND);
const pct = (v: { toString(): string }) => money(v.toString()).toString();

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly pdf: PdfService,
    private readonly clock: Clock,
  ) {}

  /**
   * The store credit a credit note gave, and the customer's balance right after it. A later reprint
   * shows the same balance, whatever was spent since.
   */
  private async creditGiven(creditNoteId: string) {
    const given = await this.prisma.storeCreditTransaction.findFirst({
      where: { sourceId: creditNoteId, source: 'CREDIT_NOTE' },
    });
    if (!given) return null;
    const upTo = await this.prisma.storeCreditTransaction.aggregate({
      where: { customerId: given.customerId, at: { lte: given.at } },
      _sum: { amount: true },
    });
    return {
      amount: given.amount.toFixed(2),
      balance: (upTo._sum.amount ?? given.amount).toFixed(2),
    };
  }

  async business(): Promise<{ b: Business; tz: string }> {
    const s = await requireBusiness(this.prisma);
    const logo = await this.settings.logo('print').catch(() => null);
    return {
      tz: s.timeZone || DEFAULT_TIME_ZONE,
      b: {
        name: s.businessName,
        address: `${s.addressLine}, ${s.city}, ${s.province} ${s.postalCode}`,
        addressLine: s.addressLine,
        cityLine: `${s.city}, ${provinceName(s.province)} ${s.postalCode}`,
        website: s.website,
        tagline: s.tagline,
        phone: s.phone,
        email: s.email,
        gstNumber: s.gstNumber,
        logoDataUrl: logo ? `data:${logo.mimeType};base64,${logo.bytes.toString('base64')}` : null,
        returnPolicy: s.returnPolicyText,
        thankYou: s.thankYouText,
      },
    };
  }

  /**
   * Owner 2026-12-30: a receipt for an invoice of an edited order shows what every invoice of the
   * order still owed right after this receipt (payments up to its last R-number), and the total.
   * Null for an order of one invoice.
   */
  private async orderDueAfter(invoiceId: string, upToReceipt: number) {
    const ids = await orderInvoiceIds(this.prisma, invoiceId);
    if (ids.length < 2) return null;
    const invoices = await this.prisma.invoice.findMany({
      where: { id: { in: ids }, status: { not: 'CANCELLED' } },
      include: { allocations: { include: { payment: { select: { number: true } } } } },
      orderBy: { number: 'asc' },
    });
    const lines = invoices.map((i) => {
      const paid = i.allocations
        .filter((a) => a.payment.number <= upToReceipt)
        .reduce((t, a) => t.plus(a.amount.toString()), money('0'));
      const due = round2(money(i.total.toString()).minus(i.amountCredited.toString()).minus(paid));
      return {
        invoiceId: i.id,
        invoiceNumber: i.number,
        due: (due.isNegative() ? round2('0') : due).toFixed(2),
      };
    });
    const total = round2(lines.reduce((t, l) => t.plus(l.due), money('0')));
    return { lines, total: total.toFixed(2) };
  }

  /** The PDF of a document, with the file name to save it as. */
  async pdfOf(kind: DocumentKind, id: string): Promise<{ bytes: Buffer; fileName: string }> {
    const { html, fileName, paper, footer } = await this.html(kind, id);
    return { bytes: await this.pdf.render(html, paper, footer), fileName };
  }

  async html(
    kind: DocumentKind,
    id: string,
  ): Promise<{
    html: string;
    fileName: string;
    paper: 'Letter' | '80mm';
    title: string;
    /** Page footer: "Page 1 of 2 for INVOICE #1128". */
    footer?: string;
  }> {
    const { b, tz } = await this.business();
    switch (kind) {
      case 'invoice':
        return this.invoiceDocument(await this.invoice(id), b, tz, null);
      case 'invoice-version': {
        // §25: an earlier version of a revised invoice, printed again (the revision that replaced it).
        const rev = await this.prisma.invoiceRevision.findUnique({ where: { id } });
        if (!rev) throw new AppError('NOT_FOUND', 'Version not found.', HttpStatus.NOT_FOUND);
        const live = await this.invoice(rev.invoiceId);
        const v = rev.previous as unknown as InvoiceVersion;
        const rows = await this.prisma.invoiceLine.findMany({
          where: { id: { in: v.lines.map((l) => l.id) } },
          include: {
            approvedBy: { select: { fullName: true } },
            components: {
              include: {
                sku: {
                  include: { variant: true, piece: true, product: { include: { category: true } } },
                },
              },
            },
          },
        });
        const dec = (x: string) => new Prisma.Decimal(x);
        const lines = v.lines.map((vl) => {
          const row = rows.find((r) => r.id === vl.id)!;
          return {
            ...row,
            quantity: vl.quantity,
            unitPrice: dec(vl.unitPrice),
            discountType: vl.discountType,
            discountValue: vl.discountValue ? dec(vl.discountValue) : null,
            discountAmount: dec(vl.discountAmount),
            lineTotal: dec(vl.lineTotal),
            components: vl.components.map((vc) => {
              const c = row.components.find((x) => x.id === vc.id)!;
              return { ...c, quantity: vc.quantity, allocatedAmount: dec(vc.allocatedAmount) };
            }),
          };
        });
        const i = {
          ...live,
          itemsTotal: dec(v.itemsTotal),
          discountTotal: dec(v.discountTotal),
          deliveryCharge: dec(v.deliveryCharge),
          subtotal: dec(v.subtotal),
          taxTotal: dec(v.taxTotal),
          total: dec(v.total),
          amountPaid: dec(v.amountPaid),
          amountCredited: dec(v.amountCredited),
          revisionNo: v.revisionNo,
          revisedAt: v.revisionNo > 0 ? new Date(v.at) : null,
          lines,
          allocations: v.payments.flatMap((vp) => {
            const a = live.allocations.find((x) => x.paymentId === vp.paymentId);
            return a ? [{ ...a, amount: dec(vp.amount) }] : [];
          }),
          creditNotes: live.creditNotes.filter((c) => c.issuedAt < rev.at),
        };
        return this.invoiceDocument(i, b, tz, {
          supersededBy: rev.revisionNo,
          at: rev.at,
        });
      }
      case 'thermal': {
        const i = await this.invoice(id);
        const cash = i.allocations
          .map((a) => a.payment)
          .filter((p) => p.method === 'CASH' && p.tendered)
          .sort((a, c) => c.number - a.number)[0];
        return {
          paper: '80mm',
          fileName: `receipt-${i.number}.pdf`,
          title: `Receipt #${i.number}`,
          html: thermalHtml(b, {
            invoiceNumber: i.number,
            dateTime: shopDateTime(i.issuedAt, tz),
            cashier: i.createdBy.fullName,
            workstation: i.workstation?.name ?? null,
            customer: customerName(i.customer),
            lines: i.lines.map((l) => ({
              description: l.description,
              note: serviceDetail(l),
              quantity: l.quantity,
              unitPrice: l.unitPrice.toFixed(2),
              amount: l.lineTotal.toFixed(2),
            })),
            discount: i.discountTotal.toFixed(2),
            deliveryCharge: i.deliveryCharge.toFixed(2),
            subtotal: i.subtotal.toFixed(2),
            taxRatePct: pct(i.taxRatePct),
            taxTotal: i.taxTotal.toFixed(2),
            total: i.total.toFixed(2),
            cash: cash
              ? {
                  rounding: cash.cashRounding.toFixed(2),
                  due: round2(
                    money(cash.amount.toString()).plus(cash.cashRounding.toString()),
                  ).toFixed(2),
                  tendered: cash.tendered!.toFixed(2),
                  change: (cash.changeGiven ?? money('0')).toFixed(2),
                }
              : null,
            paid: i.amountPaid.toFixed(2),
            balance: invoiceOwing(i).toFixed(2),
          }),
        };
      }
      case 'refund': {
        // Money back on an Edit order revision (client 2026-12-30): id = the revision.
        const rev = await this.prisma.invoiceRevision.findUnique({
          where: { id },
          include: {
            invoice: { include: { customer: true } },
            createdBy: { select: { fullName: true } },
            approvedBy: { select: { fullName: true } },
            refunds: { orderBy: { at: 'asc' } },
          },
        });
        if (!rev) throw notFound('Refund');
        const credit = await this.prisma.storeCreditTransaction.findMany({
          where: { source: 'INVOICE_REVISED', sourceId: rev.id },
        });
        const prev = rev.previous as unknown as InvoiceVersion;
        const i = rev.invoice;
        return {
          paper: 'Letter',
          fileName: `refund-invoice-${i.number}-revision-${rev.revisionNo}.pdf`,
          title: `Refund — invoice #${i.number}`,
          footer: `REFUND — INVOICE #${i.number}`,
          html: refundReceiptHtml(b, {
            invoiceNumber: i.number,
            revisionNo: rev.revisionNo,
            dateTime: shopDateTime(rev.at, tz),
            processedBy: rev.createdBy.fullName,
            approvedBy: rev.approvedBy.fullName,
            customer: { name: customerName(i.customer), phone: i.customer.phone },
            changes: Array.isArray(rev.changes) ? (rev.changes as string[]) : [],
            totalBefore: rev.previousTotal.toFixed(2),
            totalAfter: rev.newTotal.toFixed(2),
            paid: money(prev.amountPaid).plus(prev.amountCredited).toFixed(2),
            back: rev.back.toFixed(2),
            rows: [
              ...rev.refunds.map((r) => ({
                method: methodLabel(r.method),
                reference: r.reference,
                amount: r.amount.toFixed(2),
                cashRounding: r.cashRounding.toFixed(2),
              })),
              ...credit.map((c) => ({
                method: 'Store credit',
                reference: null,
                amount: c.amount.toFixed(2),
                cashRounding: '0.00',
              })),
            ],
          }),
        };
      }
      case 'receipt': {
        const p = await this.prisma.payment.findUnique({
          where: { id },
          include: {
            customer: true,
            receivedBy: { select: { fullName: true } },
            financeCompany: true,
          },
        });
        if (!p) throw notFound('Payment');
        // A split payment (client 2026-12-11): one receipt, the first R-number, every method.
        const parts = p.splitId
          ? await this.prisma.payment.findMany({
              where: { splitId: p.splitId },
              include: { financeCompany: true },
              orderBy: { number: 'asc' },
            })
          : [p];
        const first = parts[0]!;
        const partIds = new Set(parts.map((x) => x.id));
        const partsTotal = round2(parts.reduce((t, x) => t.plus(x.amount.toString()), money('0')));
        // One payment collected on a delivery for several invoices of an order (§24).
        const invoiceIds = [
          ...new Set(parts.map((x) => x.forInvoiceId).filter((x): x is string => !!x)),
        ];
        const lastNumber = Math.max(...parts.map((x) => x.number));
        const order = p.forInvoiceId ? await this.orderDueAfter(p.forInvoiceId, lastNumber) : null;
        if (invoiceIds.length > 1) {
          const invoices = await this.prisma.invoice.findMany({
            where: { id: { in: invoiceIds } },
            orderBy: { number: 'asc' },
          });
          const dueOf = (id: string) =>
            order?.lines.find((l) => l.invoiceId === id)?.due ??
            invoiceOwing(invoices.find((i) => i.id === id)!).toFixed(2);
          const cash = parts.find((x) => x.method === 'CASH' && x.tendered);
          const rounding = round2(
            parts.reduce((t, x) => t.plus(x.cashRounding.toString()), money('0')),
          );
          const still = round2(invoices.reduce((t, i) => t.plus(invoiceOwing(i)), money('0')));
          return {
            paper: 'Letter',
            fileName: `receipt-R-${first.number}.pdf`,
            title: `Receipt R-${first.number}`,
            html: receiptHtml(b, {
              receipt: `R-${first.number}`,
              dateTime: shopDateTime(first.receivedAt, tz),
              date: shopDate(first.receivedAt, tz),
              receivedBy: p.receivedBy.fullName,
              customer: { name: customerName(p.customer), phone: p.customer.phone },
              invoiceNumber: null,
              invoiceNumbers: invoices.map((i) => i.number),
              rows: parts.map((x) => ({
                receipt: `R-${x.number}`,
                method: paidByLabel(x),
                reference: x.reference,
                amount: x.amount.toFixed(2),
                invoiceNumber: invoices.find((i) => i.id === x.forInvoiceId)?.number,
                balanceAfter: dueOf(x.forInvoiceId!),
              })),
              amount: partsTotal.toFixed(2),
              pending: p.status === 'PENDING_VERIFICATION',
              cashRounding: rounding.toFixed(2),
              tendered: cash?.tendered?.toFixed(2) ?? null,
              change: cash?.changeGiven?.toFixed(2) ?? null,
              invoiceTotal: '0.00',
              paidBefore: '0.00',
              balanceAfter: round2(
                invoiceIds.reduce((t, id) => t.plus(dueOf(id)), money('0')),
              ).toFixed(2),
              // The whole order's balance is in the "still due on this order" box instead.
              dueNote:
                !order && still.greaterThan(0)
                  ? `Remaining balance of $${still.toFixed(2)} is due.`
                  : null,
              ...(order ? { orderDue: order } : {}),
            }),
          };
        }
        const cashPart = parts.find((x) => x.method === 'CASH');
        const invoice = p.forInvoiceId
          ? await this.prisma.invoice.findUnique({
              where: { id: p.forInvoiceId },
              include: { allocations: { include: { payment: true } }, deliveries: true },
            })
          : null;
        const before = invoice
          ? round2(
              invoice.allocations
                .filter((a) => a.payment.number < first.number && !partIds.has(a.paymentId))
                .reduce((t, a) => t.plus(a.amount.toString()), money('0')),
            )
          : round2('0');
        const thisApplied = round2(
          (invoice?.allocations ?? [])
            .filter((a) => partIds.has(a.paymentId))
            .reduce((t, a) => t.plus(a.amount.toString()), money('0')),
        );
        const after = invoice
          ? round2(
              money(invoice.total.toString())
                .minus(invoice.amountCredited.toString())
                .minus(before)
                .minus(thisApplied),
            )
          : round2('0');
        const next = invoice?.deliveries
          .filter((d) => ['SCHEDULED', 'OUT_FOR_DELIVERY'].includes(d.status) && d.scheduledDate)
          .sort((a, c) => a.scheduledDate!.getTime() - c.scheduledDate!.getTime())[0];
        return {
          paper: 'Letter',
          fileName: `receipt-R-${first.number}.pdf`,
          title: `Receipt R-${first.number}`,
          html: receiptHtml(b, {
            receipt: `R-${first.number}`,
            dateTime: shopDateTime(first.receivedAt, tz),
            date: shopDate(first.receivedAt, tz),
            receivedBy: p.receivedBy.fullName,
            customer: { name: customerName(p.customer), phone: p.customer.phone },
            invoiceNumber: invoice?.number ?? null,
            rows: parts.map((x) => ({
              receipt: `R-${x.number}`,
              method: paidByLabel(x),
              reference: x.reference,
              amount: x.amount.toFixed(2),
            })),
            amount: partsTotal.toFixed(2),
            pending: p.status === 'PENDING_VERIFICATION',
            cashRounding: (cashPart?.cashRounding ?? money('0')).toFixed(2),
            tendered: cashPart?.tendered?.toFixed(2) ?? null,
            change: cashPart?.changeGiven?.toFixed(2) ?? null,
            invoiceTotal: invoice?.total.toFixed(2) ?? '0.00',
            paidBefore: before.toFixed(2),
            balanceAfter: (after.isNegative() ? round2('0') : after).toFixed(2),
            dueNote: after.greaterThan(0)
              ? `Remaining balance of $${after.toFixed(2)} is due${next ? ` on delivery (${columnDay(next.scheduledDate!)})` : ''}.`
              : null,
            ...(order ? { orderDue: order } : {}),
          }),
        };
      }
      case 'estimate': {
        const e = await this.prisma.estimate.findUnique({
          where: { id },
          include: {
            lines: { orderBy: { lineNo: 'asc' } },
            customer: { include: { addresses: true } },
            createdBy: { select: { fullName: true } },
          },
        });
        if (!e) throw notFound('Estimate');
        const address = e.customer?.addresses.find((a) => a.isDefault) ?? e.customer?.addresses[0];
        const subtotal = money(e.estSubtotal.toString());
        return {
          paper: 'Letter',
          fileName: `estimate-E-${e.number}.pdf`,
          title: `Estimate E-${e.number}`,
          html: estimateHtml(b, {
            number: e.number,
            date: shopDate(e.issuedAt, tz),
            preparedBy: e.createdBy.fullName,
            customer: e.customer
              ? {
                  name: customerName(e.customer),
                  phone: e.customer.phone,
                  address: address ? addressText(address) : null,
                }
              : null,
            notes: e.notes,
            lines: e.lines.map((l) => ({
              description: l.description,
              quantity: l.quantity,
              estUnitPrice: l.estUnitPrice.toFixed(2),
              estAmount: l.estAmount.toFixed(2),
            })),
            subtotal: e.estSubtotal.toFixed(2),
            taxRatePct: subtotal.greaterThan(0)
              ? money(e.estTaxTotal.toString())
                  .dividedBy(subtotal)
                  .times(100)
                  .toDecimalPlaces(0)
                  .toString()
              : '5',
            taxTotal: e.estTaxTotal.toFixed(2),
            total: e.estTotal.toFixed(2),
          }),
        };
      }
      case 'quotation': {
        const q = await this.prisma.quotation.findUnique({
          where: { id },
          include: {
            lines: { orderBy: { lineNo: 'asc' }, include: { sku: true } },
            customer: { include: { addresses: true } },
            createdBy: { select: { fullName: true } },
          },
        });
        if (!q) throw notFound('Estimate');
        const address = q.customer.addresses.find((a) => a.isDefault) ?? q.customer.addresses[0];
        return {
          paper: 'Letter',
          fileName: `${quoteName(q).toLowerCase()}-${quoteLabel(q)}.pdf`,
          title: `${quoteName(q)} ${quoteLabel(q)}`,
          html: quotationHtml(b, {
            kind: q.kind,
            number: q.number,
            date: shopDate(q.issuedAt, tz),
            revised: q.revisedAt ? shopDate(q.revisedAt, tz) : null,
            validUntil: columnDay(q.validUntil),
            preparedBy: q.createdBy.fullName,
            customer: {
              name: customerName(q.customer),
              phone: q.customer.phone,
              address: address ? addressText(address) : null,
            },
            lines: q.lines.map((l) => {
              const [name, sub] =
                l.lineType === 'SERVICE'
                  ? [l.description, serviceDetail(l)]
                  : l.description.split(' — ');
              return {
                description: name ?? l.description,
                sub:
                  l.lineType === 'SERVICE'
                    ? (sub ?? '')
                    : [sub, l.note].filter(Boolean).join(' · '),
                quantity: l.quantity,
                unitPrice: l.unitPrice.toFixed(2),
                discount: l.discountAmount.greaterThan(0) ? l.discountAmount.toFixed(2) : null,
                amount: l.lineTotal.toFixed(2),
              };
            }),
            sheet: {
              party: {
                name: customerName(q.customer),
                addressLines: address
                  ? [
                      address.line1,
                      address.line2,
                      `${address.city}, ${provinceName(address.province)} ${address.postalCode}`,
                    ].filter((x): x is string => !!x)
                  : [],
                phone: q.customer.phone,
              },
              items: q.lines.map((l) => ({
                code: l.lineType === 'ITEM' ? (l.sku?.code ?? '') : '',
                quantity: l.quantity,
                description: l.description,
                pieces: [
                  l.lineType === 'SERVICE' ? serviceDetail(l) : l.note ? `Note: ${l.note}` : '',
                ].filter(Boolean),
                unitPrice: l.unitPrice.toFixed(2),
                total: round2(money(l.unitPrice.toString()).times(l.quantity)).toFixed(2),
              })),
              itemsTotal: q.itemsTotal.toFixed(2),
              discountTotal: q.discountTotal.toFixed(2),
            },
            deliveryCharge: q.deliveryCharge.toFixed(2),
            subtotal: q.subtotal.toFixed(2),
            taxRatePct: pct(q.taxRatePct),
            taxTotal: q.taxTotal.toFixed(2),
            total: q.total.toFixed(2),
          }),
        };
      }
      case 'credit-note': {
        const cn = await this.prisma.creditNote.findUnique({
          where: { id },
          include: {
            invoice: {
              include: {
                customer: true,
                lines: {
                  where: LIVE,
                  orderBy: { lineNo: 'asc' },
                  include: { components: { where: LIVE } },
                },
              },
            },
            createdBy: { select: { fullName: true } },
            approvedBy: { select: { fullName: true } },
            refunds: true,
            returnRecord: true,
            exchange: { include: { newInvoice: { select: { number: true } } } },
            orderEdit: { select: { changes: true, newInvoice: { select: { number: true } } } },
            lines: {
              include: {
                component: { include: { line: true, sku: { include: { variant: true } } } },
              },
            },
          },
        });
        if (!cn) throw notFound('Credit note');
        const r = cn.returnRecord;
        const settled: { label: string; amount: string }[] = [];
        if (r && r.appliedToBalance.greaterThan(0))
          settled.push({ label: 'Off the invoice balance', amount: r.appliedToBalance.toFixed(2) });
        for (const f of cn.refunds)
          settled.push({
            label: `Refunded: ${methodLabel(f.method)}${f.cashRounding.isZero() ? '' : ` (cash rounding ${f.cashRounding.toFixed(2)})`}${f.reference ? ` · Ref ${f.reference}` : ''}`,
            amount: f.amount.toFixed(2),
          });
        const credit = await this.creditGiven(cn.id);
        // Some pieces cancelled (client 2026-12-28): the part that lowered the balance still owed.
        if (cn.reason === 'PIECES_CANCELLED' || cn.reason === 'ORDER_EDITED') {
          const out = cn.refunds.reduce(
            (t, f) => t.plus(f.amount.minus(f.cashRounding).toString()),
            money(credit?.amount ?? '0'),
          );
          const off = round2(money(cn.total.toString()).minus(out));
          if (off.greaterThan(0))
            settled.unshift({ label: 'Off the invoice balance', amount: off.toFixed(2) });
        }
        const services = serviceRowsForPrint(
          cn.reason === 'CANCELLATION' ? cn.invoice.lines : [],
          cn.lines,
        );
        // Orders cancelled before 2026-12-14 were saved without the GST of each row.
        const stored = cn.lines.map((l) => money(l.taxAmount.toString()));
        const rowTax = sum(stored).equals(cn.taxTotal.toString())
          ? stored
          : creditNoteRowTax(
              cn.lines.map((l, n) => ({
                amount: l.amount.toString(),
                taxable: services.details[n]!.taxable,
              })),
              cn.taxTotal.toString(),
            );
        if (cn.orderEdit) {
          // Edit order (client 2026-12-29): the part that paid the new invoice, then store credit.
          const used = money(
            editChanges(cn.orderEdit.changes).creditUsed[`CN-${cn.number}`] ?? '0',
          );
          const newNumber = cn.orderEdit.newInvoice?.number;
          if (used.greaterThan(0) && newNumber)
            settled.push({
              label: `Used on the new invoice #${newNumber} (order change)`,
              amount: round2(used).toFixed(2),
            });
          const left = round2(money(credit?.amount ?? '0').minus(used));
          if (credit && left.greaterThan(0))
            settled.push({
              label: `Store credit ${formatMoney(left)} — balance now ${formatMoney(credit.balance)}`,
              amount: left.toFixed(2),
            });
        } else if (cn.exchange) {
          const refundedOut = cn.refunds.reduce(
            (t, f) => t.plus(f.amount.minus(f.cashRounding).toString()),
            money('0'),
          );
          const used = money(r?.refunded.toString() ?? '0').minus(refundedOut);
          if (used.greaterThan(0))
            settled.push({
              label: `Used on the new invoice #${cn.exchange.newInvoice.number} (exchange)`,
              amount: round2(used).toFixed(2),
            });
        } else if (credit)
          // The customer's proof (owner 2026-12-14), for returns and cancelled orders.
          settled.push({
            label: `Store credit ${formatMoney(credit.amount)} — balance now ${formatMoney(credit.balance)}`,
            amount: credit.amount,
          });
        if (!r && cn.reason === 'CANCELLATION')
          settled.push({ label: 'Order cancelled', amount: cn.total.toFixed(2) });
        return {
          paper: 'Letter',
          fileName: `credit-note-CN-${cn.number}.pdf`,
          title: `Credit note CN-${cn.number}`,
          html: creditNoteHtml(b, {
            label: `CN-${cn.number}`,
            date: shopDate(cn.issuedAt, tz),
            invoiceNumber: cn.invoice.number,
            processedBy: cn.createdBy.fullName,
            approvedBy: cn.approvedBy?.fullName ?? null,
            customer: { name: customerName(cn.invoice.customer), phone: cn.invoice.customer.phone },
            reason:
              cn.reason === 'PIECES_CANCELLED'
                ? `Cancellation (some pieces)${cn.note ? ` — ${cn.note}` : ''}`
                : cn.reason === 'ORDER_EDITED'
                  ? `Order changed (${cn.orderEdit?.newInvoice ? `new invoice #${cn.orderEdit.newInvoice.number}` : 'no new invoice'})${cn.note ? ` — ${cn.note}` : ''}`
                  : (cn.note ?? cn.reason),
            windowNote: r
              ? r.windowOverrideReason
                ? 'After the return window — allowed by the Owner'
                : 'Within the return window'
              : null,
            lines: [
              ...cn.lines.map((l, n) => ({
                description: l.component
                  ? l.component.line.lineType === 'SET'
                    ? `${l.component.line.description} — ${l.component.pieceName}`
                    : l.component.line.description
                  : l.description,
                sub: l.component
                  ? `${l.component.sku.variant.name} · ${l.component.sku.code}${l.returnedToStatus === 'DAMAGED' ? ' · damaged' : ''}`
                  : services.details[n]!.note,
                quantity: l.quantity,
                amount: l.amount.toFixed(2),
                tax: rowTax[n]!.toFixed(2),
                total: rowTax[n]!.plus(l.amount.toString()).toFixed(2),
              })),
              ...services.extra.map((s) => ({
                description: s.description,
                sub: s.note,
                quantity: 1,
                amount: '0.00',
                tax: '0.00',
                total: '0.00',
              })),
            ],
            subtotal: cn.subtotal.toFixed(2),
            taxTotal: cn.taxTotal.toFixed(2),
            total: cn.total.toFixed(2),
            settled,
            balanceNow:
              cn.invoice.status === 'CANCELLED' ? '0.00' : invoiceOwing(cn.invoice).toFixed(2),
          }),
        };
      }
      case 'purchase-order': {
        const o = await this.prisma.purchaseOrder.findUnique({
          where: { id },
          include: {
            supplier: true,
            createdBy: { select: { fullName: true } },
            lines: {
              orderBy: { id: 'asc' },
              include: {
                sku: { include: { product: true, variant: true, piece: true } },
                forComponent: { include: { line: { include: { invoice: true } } } },
              },
            },
          },
        });
        if (!o) throw notFound('Purchase order');
        const rates = await this.prisma.taxRate.findMany({ where: { code: 'GST' } });
        const gstPct = taxRateOn(
          rates.map((r) => ({
            ratePct: r.ratePct.toString(),
            effectiveFrom: columnDay(r.effectiveFrom),
            effectiveTo: columnDay(r.effectiveTo),
          })),
          shopDate(this.clock.now(), tz),
        ).toString();
        const t = purchaseTotals(
          o.lines.map((l) => ({ quantity: l.quantity, unitCost: l.unitCost.toString() })),
          gstPct,
        );
        const label = `PO-${o.number}`;
        return {
          paper: 'Letter',
          fileName: `purchase-order-${label}.pdf`,
          title: `Purchase order ${label}`,
          html: purchaseOrderHtml(b, {
            label,
            date: columnDay(o.orderedAt),
            expectedAt: columnDay(o.expectedAt),
            status: o.status,
            orderedBy: o.createdBy.fullName,
            supplier: {
              name: o.supplier.name,
              contactName: o.supplier.contactName,
              address: o.supplier.address,
              phone: o.supplier.phone,
              email: o.supplier.email,
            },
            lines: o.lines.map((l) => ({
              description:
                l.sku.product.sellAs === 'SET'
                  ? `${l.sku.product.name} — ${l.sku.piece.name}`
                  : l.sku.product.name,
              sub: `${l.sku.variant.name} · ${l.sku.code}${l.forComponent ? ` · Special order (our ref. #${l.forComponent.line.invoice.number})` : ''}`,
              quantity: l.quantity,
              unitCost: l.unitCost.toFixed(2),
              amount: round2(money(l.unitCost.toString()).times(l.quantity)).toFixed(2),
            })),
            subtotal: t.subtotal.toFixed(2),
            gstPct: money(gstPct).toString(),
            gst: t.gst.toFixed(2),
            total: t.total.toFixed(2),
            notes: o.notes,
          }),
        };
      }
      case 'delivery-note': {
        const d = await this.prisma.delivery.findUnique({
          where: { id },
          include: {
            invoice: { include: { customer: true } },
            deliveryPerson: true,
            items: {
              include: {
                component: {
                  include: {
                    sku: {
                      include: {
                        variant: true,
                        piece: true,
                        product: { include: { category: true } },
                      },
                    },
                    line: { include: { invoice: true } },
                  },
                },
              },
            },
          },
        });
        if (!d) throw notFound('Delivery');
        // An edited order's pieces of other invoices on this note (owner 2026-12-29).
        const others = [
          ...new Map(
            d.items
              .map((i) => i.component.line.invoice)
              .filter((x) => x.id !== d.invoiceId)
              .map((x) => [x.id, x]),
          ).values(),
        ].sort((a, b) => a.number - b.number);
        return {
          paper: 'Letter',
          fileName: `delivery-note-DN-${d.number}.pdf`,
          title: `Delivery note DN-${d.number}`,
          html: deliveryNoteHtml(b, {
            label: `DN-${d.number}`,
            pickup: d.type === 'PICKUP',
            when: d.scheduledDate
              ? `${columnDay(d.scheduledDate)}${d.windowStart ? `, ${d.windowStart}–${d.windowEnd ?? ''}` : ''}`
              : 'to be arranged',
            invoiceNumber: d.invoice.number,
            ...(others.length ? { alsoInvoices: others.map((x) => x.number) } : {}),
            customer: { name: customerName(d.invoice.customer), phone: d.invoice.customer.phone },
            address: d.addressText,
            instructions: d.instructions,
            items: d.items.map((i) => ({
              name: `${i.component.line.description.replace(/ \(.*\)$/, '')}${i.component.line.lineType === 'SET' ? ` — ${i.component.pieceName}` : ''} — ${i.component.sku.variant.name}${sizeOf(i.component.sku) ? ` · ${sizeOf(i.component.sku)}` : ''}`,
              code: i.component.sku.code,
              quantity: i.quantity,
            })),
            balance: others
              .reduce((t, x) => t.plus(invoiceOwing(x)), invoiceOwing(d.invoice))
              .toFixed(2),
            deliveredBy: deliveredBy(d.deliveryPerson),
          }),
        };
      }
    }
  }

  /** The invoice PDF — the current version, or an earlier one of a revised invoice (§25). */
  private async invoiceDocument(
    i: Awaited<ReturnType<DocumentsService['invoice']>>,
    b: Awaited<ReturnType<DocumentsService['business']>>['b'],
    tz: string,
    old: { supersededBy: number; at: Date } | null,
  ): Promise<{ html: string; fileName: string; paper: 'Letter'; title: string; footer: string }> {
    // An edited order's pieces may ride on a delivery of another invoice of the order (owner
    // 2026-12-30): its day and driver count for this invoice too.
    const shared = await this.prisma.delivery.findMany({
      where: {
        invoiceId: { not: i.id },
        items: { some: { component: { line: { invoiceId: i.id } } } },
      },
      include: { deliveryPerson: true },
      orderBy: { number: 'asc' },
    });
    const deliveries = [...i.deliveries, ...shared];
    const delivery = deliveries.find((d) => d.status !== 'CANCELLED' && d.type === 'DELIVERY');
    // Header "Delivery date" (client 2026-12-20): the first booked delivery day; a sale with
    // nothing to deliver is "Pickup"; a delivery without a day yet is "To be scheduled".
    const deliveryDays = deliveries
      .filter((d) => d.status !== 'CANCELLED' && d.type === 'DELIVERY' && d.scheduledDate)
      .map((d) => d.scheduledDate!)
      .sort((a, c) => a.getTime() - c.getTime());
    const delivers =
      deliveries.some((d) => d.status !== 'CANCELLED' && d.type === 'DELIVERY') ||
      i.lines.some((l) => l.fulfilment === 'DELIVERY');
    const deliveryDate = deliveryDays[0]
      ? longDate(deliveryDays[0], 'UTC')
      : delivers
        ? 'To be scheduled'
        : 'Pickup';
    const address = i.customer.addresses.find((a) => a.isDefault) ?? i.customer.addresses[0];
    // §25: money back on a revision lowered the payments on the invoice; each payment still prints
    // what was paid, and what went back shows as "Refunded to the customer".
    const revisions = await this.prisma.invoiceRevision.findMany({
      where: { invoiceId: i.id, revisionNo: { lte: i.revisionNo } },
      select: { unallocated: true },
    });
    const lowered = (paymentId: string) =>
      revisions
        .flatMap((r) => r.unallocated as { paymentId: string; amount: string }[])
        .filter((u) => u.paymentId === paymentId)
        .reduce((t, u) => t.plus(u.amount), money('0'));
    const allocations = [...i.allocations]
      .sort((a, c) => a.payment.number - c.payment.number)
      .map((a) => ({ ...a, shown: money(a.amount.toString()).plus(lowered(a.paymentId)) }))
      .filter((a) => a.shown.greaterThan(0));
    const allocated = allocations.reduce((t, a) => t.plus(a.shown), money('0'));
    const notes = [...i.creditNotes].sort((a, c) => a.number - c.number);
    const noteSum = notes.reduce((t, c) => t.plus(c.total.toString()), money('0'));
    // Each credit note on its own line when they add up to what the invoice was credited;
    // otherwise one "Credits" line, so the totals always add up.
    const credits = i.amountCredited.greaterThan(0)
      ? noteSum.equals(i.amountCredited.toString())
        ? notes.map((c) => ({
            label:
              c.reason === 'PIECES_CANCELLED'
                ? `Credit note CN-${c.number} (pieces cancelled)`
                : c.reason === 'ORDER_EDITED'
                  ? `Credit note CN-${c.number} (order changed)`
                  : `Credit note CN-${c.number} on ${longDate(c.issuedAt, tz)}`,
            amount: c.total.toFixed(2),
          }))
        : [{ label: 'Credits', amount: i.amountCredited.toFixed(2) }]
      : [];
    const refunded = round2(allocated.minus(i.amountPaid.toString()));
    // Edit order (client 2026-12-29, Q2): "Order change for invoice #184 (credit note CN-15)".
    const edit = i.madeByEdit;
    const editSources = edit?.creditNotes.length
      ? edit.creditNotes.map((c) => ({ invoice: c.invoice.number, note: `CN-${c.number}` }))
      : [];
    const orderChange = edit
      ? editSources.length
        ? editSources.length === 1
          ? `Invoice #${editSources[0]!.invoice} (credit note ${editSources[0]!.note})`
          : `Invoices ${editSources.map((x) => `#${x.invoice} (${x.note})`).join(', ')}`
        : `Invoice #${edit.startedFrom.number}`
      : null;
    const creditFrom = `${editSources.length > 1 ? 'invoices' : 'invoice'} ${editSources
      .map((x) => `#${x.invoice} (${x.note})`)
      .join(', ')}`;
    const changed = notes
      .filter((c) => c.orderEdit)
      .map(
        (c) =>
          `Order changed on ${longDate(c.orderEdit!.at, tz)}: credit note CN-${c.number}, ${
            c.orderEdit!.newInvoice
              ? `new invoice #${c.orderEdit!.newInvoice.number}`
              : 'no new invoice'
          }`,
      );
    const revised =
      i.revisionNo > 0 && i.revisedAt
        ? `${longDate(i.revisedAt, tz)} (revision ${i.revisionNo})`
        : null;
    return {
      paper: 'Letter',
      fileName: old ? `invoice-${i.number}-version-${i.revisionNo}.pdf` : `invoice-${i.number}.pdf`,
      title: `Invoice #${i.number}${old ? ` — superseded` : ''}`,
      footer: `INVOICE #${i.number}${old ? ' — SUPERSEDED' : ''}`,
      html: invoiceHtml(b, {
        number: i.number,
        revised,
        superseded: old
          ? `replaced by revision ${old.supersededBy} on ${longDate(old.at, tz)}`
          : null,
        date: longDate(i.issuedAt, tz),
        deliveryDate,
        // Due the day of the invoice = "On receipt": not printed (client 2026-12-27).
        paymentDue:
          columnDay(i.paymentDueDate) === shopDate(i.issuedAt, tz)
            ? null
            : longDate(i.paymentDueDate, 'UTC'),
        fromEstimate: i.quotation ? quoteLabel(i.quotation) : null,
        deliveredBy: deliveredBy(delivery?.deliveryPerson),
        note: i.invoiceNote,
        customer: {
          name: customerName(i.customer),
          addressLines: address
            ? [
                address.line1,
                address.line2,
                `${address.city}, ${provinceName(address.province)} ${address.postalCode}`,
              ].filter((x): x is string => !!x)
            : [],
          phone: i.customer.phone,
        },
        lines: i.lines.map((l) => this.invoiceRow(l)),
        itemsTotal: i.itemsTotal.toFixed(2),
        discountTotal: i.discountTotal.toFixed(2),
        deliveryCharge: i.deliveryCharge.toFixed(2),
        taxRatePct: pct(i.taxRatePct),
        taxTotal: i.taxTotal.toFixed(2),
        total: i.total.toFixed(2),
        orderChange,
        changed,
        payments: allocations.map((a) => ({
          // A Finance payment keeps its reference (client 2026-12-11); an order edit's credit
          // says where it came from (Q2).
          label:
            edit?.creditPaymentId === a.payment.id
              ? `Credit from ${creditFrom}`
              : `Payment on ${longDate(a.payment.receivedAt, tz)} using ${paymentWord(a.payment)}${a.payment.method === 'FINANCE' && a.payment.reference ? `, ref ${a.payment.reference}` : ''}`,
          amount: round2(a.shown).toFixed(2),
          cashRounding: a.payment.cashRounding.toFixed(2),
        })),
        credits,
        refunded: refunded.greaterThan(0) ? refunded.toFixed(2) : '0.00',
        amountDue: i.status === 'CANCELLED' ? '0.00' : invoiceOwing(i).toFixed(2),
        cancelled: i.status === 'CANCELLED',
      }),
    };
  }

  private async invoice(id: string) {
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
            components: {
              where: LIVE,
              include: {
                sku: {
                  include: { variant: true, piece: true, product: { include: { category: true } } },
                },
              },
            },
          },
        },
        allocations: { include: { payment: { include: { financeCompany: true } } } },
        deliveries: { include: { deliveryPerson: true } },
        creditNotes: {
          select: {
            number: true,
            issuedAt: true,
            total: true,
            reason: true,
            orderEdit: { select: { at: true, newInvoice: { select: { number: true } } } },
          },
        },
        quotation: { select: { kind: true, number: true } },
        madeByEdit: {
          select: {
            creditPaymentId: true,
            startedFrom: { select: { number: true } },
            creditNotes: {
              orderBy: { number: 'asc' },
              select: { number: true, invoice: { select: { number: true } } },
            },
          },
        },
      },
    });
    if (!i) throw notFound('Invoice');
    return i;
  }

  /**
   * An invoice line in the client's layout (client 2026-12-27): SKU, quantity, product name +
   * colour (+ size), unit price, and quantity × unit price; a set lists its pieces under it.
   */
  private invoiceRow(
    l: Awaited<ReturnType<DocumentsService['invoice']>>['lines'][number],
  ): ItemRow {
    const gross = round2(money(l.unitPrice.toString()).times(l.quantity)).toFixed(2);
    if (l.lineType === 'SERVICE')
      return {
        code: '',
        quantity: l.quantity,
        description: l.description,
        // The note is printed under the line.
        pieces: [serviceDetail(l)].filter(Boolean),
        unitPrice: l.unitPrice.toFixed(2),
        total: gross,
      };
    const first = l.components[0];
    const colour = first?.sku.variant.name ?? '';
    const size = l.lineType === 'SET' || !first ? null : sizeOf(first.sku);
    return {
      code: l.lineType === 'SET' ? '' : (first?.sku.code ?? ''),
      quantity: l.quantity,
      description: `${l.description}${colour ? ` — ${colour}` : ''}${size ? ` · ${size}` : ''}${l.lineType === 'SET' && l.priceRule ? ' · pieces removed' : ''}`,
      pieces: [
        ...(l.lineType === 'SET'
          ? l.components.map(
              (c) =>
                `${c.quantity / l.quantity} × ${c.pieceName} (${c.sku.code})${sizeOf(c.sku) ? ` · ${sizeOf(c.sku)}` : ''}`,
            )
          : []),
        // The line's note is printed under it (owner 2026-12-23).
        ...(l.note ? [`Note: ${l.note}`] : []),
      ],
      unitPrice: l.unitPrice.toFixed(2),
      total: gross,
    };
  }

  /** A sold line for print: sets as one line with their pieces under it. */
  private docLine(l: Awaited<ReturnType<DocumentsService['invoice']>>['lines'][number]): DocLine {
    const first = l.components[0];
    const colour = first?.sku.variant.name ?? '';
    return {
      description: l.description,
      sub:
        l.lineType === 'SET'
          ? `${colour}${l.priceRule ? ' · pieces removed' : ''}`
          : [colour, first ? sizeOf(first.sku) : null, `SKU ${first?.sku.code ?? ''}`]
              .filter(Boolean)
              .join(' · '),
      pieces: [
        ...(l.lineType === 'SET'
          ? l.components.map(
              (c) =>
                `${c.quantity / l.quantity} × ${c.pieceName} (${c.sku.code})${sizeOf(c.sku) ? ` · ${sizeOf(c.sku)}` : ''}`,
            )
          : []),
        // The line's note is printed under it (owner 2026-12-23).
        ...(l.note ? [`Note: ${l.note}`] : []),
      ],
      quantity: l.quantity,
      unitPrice: l.unitPrice.toFixed(2),
      discount: l.discountAmount.greaterThan(0) ? l.discountAmount.toFixed(2) : null,
      amount: l.lineTotal.toFixed(2),
    };
  }
}

/** "Size Queen" for pieces of a category that uses sizes (Beds); null otherwise. */
function sizeOf(sku: {
  piece: { dimensions: string | null };
  product: { category: { usesDimensions: boolean } };
}): string | null {
  return !sku.product.category.usesDimensions && sku.piece.dimensions
    ? `Size ${sku.piece.dimensions}`
    : null;
}

/** "Swift Movers Ltd. · (403) 555-0101" — who delivers, printed on the invoice and delivery note. */
export function deliveredBy(
  person: { name: string; phone: string | null } | null | undefined,
): string | null {
  return person ? [person.name, person.phone].filter(Boolean).join(' · ') : null;
}

/** "Finance (Acme Financial)" for a finance payment, else the method's name. */
function paidByLabel(p: { method: string; financeCompany?: { name: string } | null }) {
  return p.method === 'FINANCE' && p.financeCompany
    ? `Finance (${p.financeCompany.name})`
    : methodLabel(p.method);
}

/** "card", "e-Transfer", "cash", "store credit", "Finance (Acme Financial)" — invoice payment lines. */
export function paymentWord(p: { method: string; financeCompany?: { name: string } | null }) {
  if (p.method === 'FINANCE')
    return p.financeCompany ? `Finance (${p.financeCompany.name})` : 'Finance';
  return (
    { CARD: 'card', ETRANSFER: 'e-Transfer', CASH: 'cash', STORE_CREDIT: 'store credit' }[
      p.method
    ] ?? p.method
  );
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "November 8, 2026" in the shop's time zone (a DATE column: pass 'UTC'). */
export function longDate(d: Date, tz: string): string {
  const p = localParts(d, tz);
  return `${MONTHS[p.month - 1]} ${p.day}, ${p.year}`;
}

const PROVINCES: Record<string, string> = {
  AB: 'Alberta',
  BC: 'British Columbia',
  MB: 'Manitoba',
  NB: 'New Brunswick',
  NL: 'Newfoundland and Labrador',
  NS: 'Nova Scotia',
  NT: 'Northwest Territories',
  NU: 'Nunavut',
  ON: 'Ontario',
  PE: 'Prince Edward Island',
  QC: 'Quebec',
  SK: 'Saskatchewan',
  YT: 'Yukon',
};

/** "AB" → "Alberta" (as on the client's invoice); anything else unchanged. */
export function provinceName(code: string): string {
  return PROVINCES[code.toUpperCase()] ?? code;
}
