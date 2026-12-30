/**
 * Payments (SRS 6): Card, e-Transfer (may wait as "pending" until someone confirms it arrived),
 * Cash (rounded to 5¢ only when cash settles the balance, calculations §4), Store credit and
 * Finance (client 2026-12-11: a finance company pays the shop later; the invoice counts as paid).
 * Each payment gets a receipt number (R-…). Money above what is owed (card / e-Transfer) becomes
 * the customer's store credit; cash above it is change. A split payment (calculations §19) saves
 * several methods in one transaction, printed on one receipt.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CalculationError,
  formatMoney,
  money,
  orderPayment,
  round2,
  roundToNickel,
  splitPayment,
  takePayment,
} from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { nextNumber } from '../db/document-numbers.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CustomersService, invoiceOwing, methodLabel } from './customers.service.js';
import { requireBusiness } from '../settings/require-business.js';

const moneyText = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 500 or 500.00');

const METHOD = z.enum(['CARD', 'ETRANSFER', 'CASH', 'STORE_CREDIT', 'FINANCE']);
const reference = z
  .string()
  .trim()
  .max(60)
  .nullish()
  .transform((v) => v || null);

export const PaymentSchema = z.object({
  method: METHOD,
  /** What the customer pays towards the invoice now (full balance, an advance, or any amount). */
  amount: moneyText,
  /** Cash only: the money handed over (change = tendered − cash due). */
  tendered: moneyText.nullish(),
  reference: z
    .string()
    .trim()
    .max(60)
    .nullish()
    .transform((v) => v || null),
  /** e-Transfer only: not in the bank yet — counted once someone confirms it. */
  pending: z.boolean().default(false),
  /** FINANCE only: the finance company (Settings → Finance companies). */
  financeCompanyId: z.uuid().nullish(),
});
export type PaymentInput = z.output<typeof PaymentSchema>;

/** Split payment (calculations §19): 1–6 rows, one confirm, one transaction, one receipt. */
export const SplitSchema = z.object({
  rows: z
    .array(
      z.object({
        method: METHOD,
        /** For cash: the cash handed over (change is worked out). */
        amount: moneyText,
        reference,
        financeCompanyId: z.uuid().nullish(),
      }),
    )
    .min(1, 'Add at least one payment.')
    .max(6),
});
export type SplitInput = z.output<typeof SplitSchema>;

const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);

export interface PaymentResult {
  id: string;
  number: number;
  receipt: string;
  /** Split payment: every payment of the confirm (the receipt lists them all). */
  parts?: { receipt: string; method: string; amount: string; invoiceNumber?: number }[];
  amount: string;
  cashRounding: string;
  change: string;
  storeCreditAdded: string;
  pending: boolean;
  balanceAfter: string;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly customers: CustomersService,
  ) {}

  take(invoiceId: string, input: PaymentInput, by: AuthContext): Promise<PaymentResult> {
    return runInTransaction(this.prisma, (tx) => this.takeInTx(tx, invoiceId, input, by));
  }

  /** Inside the caller's transaction (also used by "mark delivered" for the balance collected). */
  async takeInTx(
    tx: Tx,
    invoiceId: string,
    input: PaymentInput,
    by: AuthContext,
  ): Promise<PaymentResult> {
    // Lock the invoice: two PCs taking a payment at the same time wait for each other.
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId}::uuid FOR UPDATE`;
    const invoice = await tx.invoice.findUnique({
      where: { id: invoiceId },
      include: { customer: true },
    });
    if (!invoice) throw new AppError('NOT_FOUND', 'Invoice not found.', HttpStatus.NOT_FOUND);
    if (invoice.status === 'CANCELLED')
      throw refuse('INVOICE_CANCELLED', 'This invoice is cancelled.');
    const settings = await requireBusiness(tx);
    const balance = invoiceOwing(invoice);
    if (!balance.greaterThan(0)) throw refuse('NOTHING_TO_PAY', 'Nothing is owed on this invoice.');
    const amount = round2(input.amount);
    if (!amount.greaterThan(0)) throw refuse('AMOUNT_ZERO', 'Write the amount received.');
    if (input.pending && input.method !== 'ETRANSFER')
      throw refuse('PENDING_ETRANSFER_ONLY', 'Only an e-Transfer can wait for confirmation.');
    const financeCompany = await this.financeCompanyFor(tx, input);

    // Work out what is applied, change, rounding and overpayment (packages/core).
    let applied: ReturnType<typeof round2>;
    let cashRounding = round2('0');
    let change = round2('0');
    let overpayment = round2('0');
    let tendered: string | null = null;
    if (input.method === 'CASH') {
      const cashDue = settings.cashRoundingEnabled ? roundToNickel(balance) : balance;
      const handed = round2(input.tendered ?? input.amount);
      // Also when exactly the balance was typed and the cash due is 1-2¢ more (361.19 → 361.20).
      if (amount.greaterThanOrEqualTo(cashDue) || amount.greaterThanOrEqualTo(balance)) {
        // Cash settles the balance: round to 5¢ (calculations §4).
        const r = takePayment({
          method: 'CASH',
          balance: balance.toFixed(2),
          tendered: handed.toFixed(2),
          cashRoundingEnabled: settings.cashRoundingEnabled,
        });
        if (!r.settles)
          throw refuse(
            'NOT_ENOUGH_CASH',
            `Cash due is ${formatMoney(r.amountDue)}: the customer gave ${formatMoney(handed)}.`,
          );
        applied = r.amount;
        cashRounding = r.cashRounding;
        change = r.change;
      } else {
        // Partial cash (an advance): never rounded (vector 4.11).
        if (handed.lessThan(amount))
          throw refuse(
            'NOT_ENOUGH_CASH',
            `The customer gave ${formatMoney(handed)}, less than ${formatMoney(amount)}.`,
          );
        applied = amount;
        change = handed.minus(amount);
      }
      tendered = handed.toFixed(2);
    } else {
      const r = takePayment({
        method: input.method,
        balance: balance.toFixed(2),
        tendered: amount.toFixed(2),
      });
      applied = r.amount;
      overpayment = r.overpayment;
      if (input.method === 'FINANCE' && overpayment.greaterThan(0))
        throw refuse(
          'FINANCE_TOO_MUCH',
          `Finance can pay at most what is owed: ${formatMoney(balance)}.`,
        );
      if (input.method === 'STORE_CREDIT') {
        if (overpayment.greaterThan(0))
          throw refuse(
            'STORE_CREDIT_TOO_MUCH',
            `Use at most ${formatMoney(balance)} of store credit here.`,
          );
        const available = await this.customers.storeCredit(tx, invoice.customerId);
        if (amount.greaterThan(available))
          throw refuse(
            'NOT_ENOUGH_STORE_CREDIT',
            `The customer has ${formatMoney(available)} of store credit.`,
          );
      }
    }
    const num = await nextNumber(tx, 'RECEIPT');
    const payment = await tx.payment.create({
      data: {
        number: num.number,
        customerId: invoice.customerId,
        method: input.method,
        // Money received: for card / e-Transfer the whole amount (any extra becomes store credit).
        amount: input.method === 'CASH' ? applied.toFixed(2) : amount.toFixed(2),
        cashRounding: cashRounding.toFixed(2),
        tendered,
        changeGiven: input.method === 'CASH' ? change.toFixed(2) : null,
        reference: input.reference,
        forInvoiceId: invoice.id,
        status: input.pending ? 'PENDING_VERIFICATION' : 'CONFIRMED',
        receivedById: by.userId,
        workstationId: by.workstationId,
        financeCompanyId: financeCompany?.id ?? null,
      },
    });
    let creditAdded = round2('0');
    if (!input.pending) {
      creditAdded = await this.apply(
        tx,
        payment.id,
        invoice.id,
        invoice.customerId,
        applied,
        overpayment,
      );
      if (input.method === 'STORE_CREDIT') {
        await tx.storeCreditTransaction.create({
          data: {
            customerId: invoice.customerId,
            amount: applied.negated().toFixed(2),
            source: 'USED_IN_PAYMENT',
            sourceId: payment.id,
            note: `Used on invoice #${invoice.number}`,
          },
        });
      }
    }
    await this.activity.log(
      {
        action: 'PAYMENT_RECEIVED',
        userId: by.userId,
        workstationId: by.workstationId,
        entityType: 'Payment',
        entityId: payment.id,
        details: {
          receipt: num.label,
          invoice: invoice.number,
          method: methodLabel(input.method),
          amount: payment.amount.toFixed(2),
          ...(financeCompany ? { financeCompany: financeCompany.name } : {}),
          ...(input.pending ? { pending: true } : {}),
          ...(cashRounding.isZero() ? {} : { cashRounding: cashRounding.toFixed(2) }),
          ...(creditAdded.isZero() ? {} : { storeCredit: creditAdded.toFixed(2) }),
        },
      },
      tx,
    );
    const after = await tx.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    return {
      id: payment.id,
      number: num.number,
      receipt: num.label,
      amount: payment.amount.toFixed(2),
      cashRounding: cashRounding.toFixed(2),
      change: change.toFixed(2),
      storeCreditAdded: creditAdded.toFixed(2),
      pending: input.pending,
      balanceAfter: invoiceOwing(after).toFixed(2),
    };
  }

  /** FINANCE needs an active finance company; other methods never have one. */
  private async financeCompanyFor(
    tx: Tx,
    input: { method: string; financeCompanyId?: string | null },
  ) {
    if (input.method !== 'FINANCE') return null;
    const company = input.financeCompanyId
      ? await tx.financeCompany.findUnique({ where: { id: input.financeCompanyId } })
      : null;
    if (!company?.isActive)
      throw refuse('FINANCE_COMPANY', 'Choose the finance company (Settings → Finance companies).');
    return company;
  }

  /**
   * Split payment (calculations §19, owner 2026-12-11): all rows in this one transaction. Cash
   * counts last and is rounded only when it pays everything left; no row above what is owed.
   * Every payment keeps its own R-number; the printed receipt is the first one's and lists all.
   */
  async splitInTx(
    tx: Tx,
    invoiceId: string,
    input: SplitInput,
    by: AuthContext,
  ): Promise<PaymentResult> {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId}::uuid FOR UPDATE`;
    const invoice = await tx.invoice.findUnique({ where: { id: invoiceId } });
    if (!invoice) throw new AppError('NOT_FOUND', 'Invoice not found.', HttpStatus.NOT_FOUND);
    if (invoice.status === 'CANCELLED')
      throw refuse('INVOICE_CANCELLED', 'This invoice is cancelled.');
    const settings = await requireBusiness(tx);
    const balance = invoiceOwing(invoice);
    if (!balance.greaterThan(0)) throw refuse('NOTHING_TO_PAY', 'Nothing is owed on this invoice.');
    let plan: ReturnType<typeof splitPayment>;
    try {
      plan = splitPayment({
        balance: balance.toFixed(2),
        rows: input.rows.map((r) => ({ method: r.method, amount: r.amount })),
        cashRoundingEnabled: settings.cashRoundingEnabled,
      });
    } catch (e) {
      if (e instanceof CalculationError)
        throw refuse('SPLIT_REFUSED', e.message.replace(/is (\d)/, 'is $$$1'));
      throw e;
    }
    const credit = plan.rows
      .filter((r) => r.method === 'STORE_CREDIT')
      .reduce((t, r) => t.plus(r.amount), round2('0'));
    if (credit.greaterThan(0)) {
      const available = await this.customers.storeCredit(tx, invoice.customerId);
      if (credit.greaterThan(available))
        throw refuse(
          'NOT_ENOUGH_STORE_CREDIT',
          `The customer has ${formatMoney(available)} of store credit.`,
        );
    }
    const companies = await Promise.all(input.rows.map((r) => this.financeCompanyFor(tx, r)));
    let splitId: string | null = null;
    let first: { id: string; number: number; label: string } | null = null;
    const parts: { receipt: string; method: string; amount: string }[] = [];
    let rounding = round2('0');
    let change = round2('0');
    for (const [i, row] of plan.rows.entries()) {
      const given = input.rows[i]!;
      const num = await nextNumber(tx, 'RECEIPT');
      const payment: { id: string } = await tx.payment.create({
        data: {
          number: num.number,
          customerId: invoice.customerId,
          method: row.method,
          amount: row.amount.toFixed(2),
          cashRounding: row.cashRounding.toFixed(2),
          tendered: row.tendered?.toFixed(2) ?? null,
          changeGiven: row.method === 'CASH' ? row.change.toFixed(2) : null,
          reference: given.reference,
          forInvoiceId: invoice.id,
          status: 'CONFIRMED',
          receivedById: by.userId,
          workstationId: by.workstationId,
          financeCompanyId: companies[i]?.id ?? null,
          splitId,
        },
      });
      if (!splitId) {
        splitId = payment.id;
        first = { id: payment.id, number: num.number, label: num.label };
        await tx.payment.update({ where: { id: payment.id }, data: { splitId } });
      }
      await this.apply(tx, payment.id, invoice.id, invoice.customerId, row.amount, round2('0'));
      if (row.method === 'STORE_CREDIT')
        await tx.storeCreditTransaction.create({
          data: {
            customerId: invoice.customerId,
            amount: row.amount.negated().toFixed(2),
            source: 'USED_IN_PAYMENT',
            sourceId: payment.id,
            note: `Used on invoice #${invoice.number}`,
          },
        });
      rounding = rounding.plus(row.cashRounding);
      change = change.plus(row.change);
      parts.push({ receipt: num.label, method: row.method, amount: row.amount.toFixed(2) });
      await this.activity.log(
        {
          action: 'PAYMENT_RECEIVED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Payment',
          entityId: payment.id,
          details: {
            receipt: num.label,
            invoice: invoice.number,
            method: methodLabel(row.method),
            amount: row.amount.toFixed(2),
            split: first!.label,
            ...(companies[i] ? { financeCompany: companies[i].name } : {}),
            ...(row.cashRounding.isZero() ? {} : { cashRounding: row.cashRounding.toFixed(2) }),
          },
        },
        tx,
      );
    }
    const after = await tx.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    return {
      id: first!.id,
      number: first!.number,
      receipt: first!.label,
      parts,
      amount: plan.rows.reduce((t, r) => t.plus(r.amount), round2('0')).toFixed(2),
      cashRounding: rounding.toFixed(2),
      change: change.toFixed(2),
      storeCreditAdded: '0.00',
      pending: false,
      balanceAfter: invoiceOwing(after).toFixed(2),
    };
  }

  /**
   * One payment collected on a delivery that carries pieces of several invoices of the same order
   * (calculations §24, owner 2026-12-30): split oldest first, each invoice up to its balance; cash
   * rounded once, on the last invoice it settles; card / e-Transfer above the total → store credit.
   * One payment row (R-number) per invoice, linked as one receipt (the first number lists all).
   * With only one invoice owing it is an ordinary payment.
   */
  async takeForInvoicesInTx(
    tx: Tx,
    invoiceIds: string[],
    input: PaymentInput,
    by: AuthContext,
  ): Promise<PaymentResult> {
    const all = await tx.invoice.findMany({
      where: { id: { in: invoiceIds } },
      orderBy: { number: 'asc' },
    });
    for (const i of all)
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${i.id}::uuid FOR UPDATE`;
    const fresh = await tx.invoice.findMany({
      where: { id: { in: invoiceIds } },
      include: { customer: true },
      orderBy: { number: 'asc' },
    });
    const owing = fresh.filter((i) => i.status !== 'CANCELLED' && invoiceOwing(i).greaterThan(0));
    if (owing.length <= 1) return this.takeInTx(tx, owing[0]?.id ?? invoiceIds[0]!, input, by);
    if (!['CARD', 'ETRANSFER', 'CASH'].includes(input.method))
      throw refuse('METHOD_NOT_HERE', 'Collect by card, e-Transfer or cash here.');
    if (input.pending && input.method !== 'ETRANSFER')
      throw refuse('PENDING_ETRANSFER_ONLY', 'Only an e-Transfer can wait for confirmation.');
    const settings = await requireBusiness(tx);
    let plan: ReturnType<typeof orderPayment>;
    try {
      plan = orderPayment({
        method: input.method,
        balances: owing.map((i) => invoiceOwing(i).toFixed(2)),
        amount: input.amount,
        tendered: input.method === 'CASH' ? (input.tendered ?? input.amount) : null,
        cashRoundingEnabled: settings.cashRoundingEnabled,
      });
    } catch (e) {
      if (e instanceof CalculationError)
        throw refuse(
          input.method === 'CASH' ? 'NOT_ENOUGH_CASH' : 'BAD_AMOUNT',
          e.message.replace(/is (\d)/, 'is $$$1').replace(/gave (\d)/, 'gave $$$1'),
        );
      throw e;
    }
    const used = owing
      .map((i, k) => ({ i, part: plan.parts[k]! }))
      .filter((x) => x.part.applied.greaterThan(0));
    const lastIndex = used.length - 1;
    let splitId: string | null = null;
    let first: { id: string; number: number; label: string } | null = null;
    const parts: NonNullable<PaymentResult['parts']> = [];
    let creditAdded = round2('0');
    for (const [k, { i, part }] of used.entries()) {
      const last = k === lastIndex;
      const extra = last ? plan.overpayment : round2('0');
      const num = await nextNumber(tx, 'RECEIPT');
      const payment: { id: string; amount: { toFixed: (n: number) => string } } =
        await tx.payment.create({
          data: {
            number: num.number,
            customerId: i.customerId,
            method: input.method,
            amount: part.applied.plus(extra).toFixed(2),
            cashRounding: part.cashRounding.toFixed(2),
            tendered:
              input.method === 'CASH' && last
                ? round2(input.tendered ?? input.amount).toFixed(2)
                : null,
            changeGiven:
              input.method === 'CASH' ? (last ? plan.change : round2('0')).toFixed(2) : null,
            reference: input.reference,
            forInvoiceId: i.id,
            status: input.pending ? 'PENDING_VERIFICATION' : 'CONFIRMED',
            receivedById: by.userId,
            workstationId: by.workstationId,
            splitId,
          },
        });
      if (!splitId) {
        splitId = payment.id;
        first = { id: payment.id, number: num.number, label: num.label };
        await tx.payment.update({ where: { id: payment.id }, data: { splitId } });
      }
      if (!input.pending)
        creditAdded = creditAdded.plus(
          await this.apply(tx, payment.id, i.id, i.customerId, part.applied, extra),
        );
      parts.push({
        receipt: num.label,
        method: input.method,
        amount: payment.amount.toFixed(2),
        invoiceNumber: i.number,
      });
      await this.activity.log(
        {
          action: 'PAYMENT_RECEIVED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Payment',
          entityId: payment.id,
          details: {
            receipt: num.label,
            invoice: i.number,
            method: methodLabel(input.method),
            amount: payment.amount.toFixed(2),
            split: first!.label,
            invoices: used.map((x) => `#${x.i.number}`).join(', '),
            ...(input.pending ? { pending: true } : {}),
            ...(part.cashRounding.isZero() ? {} : { cashRounding: part.cashRounding.toFixed(2) }),
            ...(extra.greaterThan(0) && !input.pending ? { storeCredit: extra.toFixed(2) } : {}),
          },
        },
        tx,
      );
    }
    const after = await tx.invoice.findMany({ where: { id: { in: owing.map((i) => i.id) } } });
    return {
      id: first!.id,
      number: first!.number,
      receipt: first!.label,
      parts,
      amount: round2(parts.reduce((t, x) => t.plus(x.amount), money('0'))).toFixed(2),
      cashRounding: plan.cashRounding.toFixed(2),
      change: plan.change.toFixed(2),
      storeCreditAdded: creditAdded.toFixed(2),
      pending: input.pending,
      balanceAfter: round2(after.reduce((t, i) => t.plus(invoiceOwing(i)), money('0'))).toFixed(2),
    };
  }

  /** Allocate a confirmed payment to the invoice; anything above the balance → store credit. */
  private async apply(
    tx: Tx,
    paymentId: string,
    invoiceId: string,
    customerId: string,
    applied: ReturnType<typeof round2>,
    overpayment: ReturnType<typeof round2>,
  ) {
    if (applied.greaterThan(0)) {
      await tx.paymentAllocation.create({
        data: { paymentId, invoiceId, amount: applied.toFixed(2) },
      });
      await tx.invoice.update({
        where: { id: invoiceId },
        data: { amountPaid: { increment: applied.toFixed(2) } },
      });
    }
    if (overpayment.greaterThan(0)) {
      await tx.storeCreditTransaction.create({
        data: {
          customerId,
          amount: overpayment.toFixed(2),
          source: 'OVERPAYMENT',
          sourceId: paymentId,
          note: 'Paid more than the balance',
        },
      });
    }
    return overpayment;
  }

  /** A pending e-Transfer arrived: count it now (calculations §13.3). Permission PAYMENT_CONFIRM. */
  async confirm(paymentId: string, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const first = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!first) throw new AppError('NOT_FOUND', 'Payment not found.', HttpStatus.NOT_FOUND);
      if (first.status !== 'PENDING_VERIFICATION')
        throw refuse('NOT_PENDING', 'This payment is not waiting for confirmation.');
      // One e-Transfer collected on a delivery for several invoices (§24): confirmed together.
      const group = first.splitId
        ? await tx.payment.findMany({
            where: { splitId: first.splitId, status: 'PENDING_VERIFICATION' },
            orderBy: { number: 'asc' },
          })
        : [first];
      let result = { balanceAfter: '0.00' };
      for (const p of group) result = await this.confirmOne(tx, p.id, by);
      return result;
    });
  }

  private async confirmOne(tx: Tx, paymentId: string, by: AuthContext) {
    {
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${paymentId}::uuid FOR UPDATE`;
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment) throw new AppError('NOT_FOUND', 'Payment not found.', HttpStatus.NOT_FOUND);
      if (payment.status !== 'PENDING_VERIFICATION')
        throw refuse('NOT_PENDING', 'This payment is not waiting for confirmation.');
      const invoice = payment.forInvoiceId
        ? await tx.invoice.findUnique({ where: { id: payment.forInvoiceId } })
        : null;
      if (!invoice) throw refuse('NO_INVOICE', 'The invoice of this payment was not found.');
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoice.id}::uuid FOR UPDATE`;
      const fresh = await tx.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
      const balance = fresh.status === 'CANCELLED' ? round2('0') : invoiceOwing(fresh);
      const amount = round2(payment.amount.toString());
      const applied = amount.lessThan(balance) ? amount : balance;
      const extra = amount.minus(applied);
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'CONFIRMED' } });
      const credit = await this.apply(
        tx,
        payment.id,
        invoice.id,
        payment.customerId,
        applied,
        extra,
      );
      await this.activity.log(
        {
          action: 'PAYMENT_CONFIRMED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Payment',
          entityId: payment.id,
          details: {
            receipt: `R-${payment.number}`,
            invoice: invoice.number,
            amount: amount.toFixed(2),
            ...(credit.isZero() ? {} : { storeCredit: credit.toFixed(2) }),
          },
        },
        tx,
      );
      return {
        balanceAfter: invoiceOwing(
          await tx.invoice.findUniqueOrThrow({ where: { id: invoice.id } }),
        ).toFixed(2),
      };
    }
  }

  /** A pending e-Transfer never arrived: void it (it never counted). Permission PAYMENT_CONFIRM. */
  async voidPending(paymentId: string, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment) throw new AppError('NOT_FOUND', 'Payment not found.', HttpStatus.NOT_FOUND);
      if (payment.status !== 'PENDING_VERIFICATION')
        throw refuse('NOT_PENDING', 'Only a pending e-Transfer can be marked as not received.');
      // The other parts of one e-Transfer collected for several invoices (§24) go with it.
      const others = payment.splitId
        ? await tx.payment.findMany({
            where: {
              splitId: payment.splitId,
              status: 'PENDING_VERIFICATION',
              id: { not: payment.id },
            },
          })
        : [];
      for (const o of [payment, ...others]) {
        await tx.payment.update({ where: { id: o.id }, data: { status: 'VOID' } });
        await this.activity.log(
          {
            action: 'PAYMENT_VOIDED',
            userId: by.userId,
            workstationId: by.workstationId,
            entityType: 'Payment',
            entityId: o.id,
            details: {
              receipt: `R-${o.number}`,
              amount: o.amount.toFixed(2),
              reason: 'e-Transfer not received',
            },
          },
          tx,
        );
      }
      return { ok: true };
    });
  }

  /** Cash due now and the figures for the payment screen. */
  quote(balance: string, cashRoundingEnabled: boolean) {
    return {
      balance,
      cashDue: (cashRoundingEnabled ? roundToNickel(balance) : money(balance)).toFixed(2),
    };
  }
}
