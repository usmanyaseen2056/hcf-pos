/**
 * Payments (SRS 6): Card, e-Transfer (may wait as "pending" until someone confirms it arrived),
 * Cash (rounded to 5¢ only when cash settles the balance, calculations §4) and Store credit.
 * Each payment gets a receipt number (R-…). Money above what is owed (card / e-Transfer) becomes
 * the customer's store credit; cash above it is change.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { formatMoney, money, round2, roundToNickel, takePayment } from '@hcf/core';
import { z } from 'zod';
import { ActivityService } from '../activity/activity.service.js';
import type { AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { nextNumber } from '../db/document-numbers.js';
import { runInTransaction, type Tx } from '../db/transaction.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CustomersService, invoiceOwing, methodLabel } from './customers.service.js';

const moneyText = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'Use an amount like 500 or 500.00');

export const PaymentSchema = z.object({
  method: z.enum(['CARD', 'ETRANSFER', 'CASH', 'STORE_CREDIT']),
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
});
export type PaymentInput = z.output<typeof PaymentSchema>;

const refuse = (code: string, message: string) => new AppError(code, message, HttpStatus.CONFLICT);

export interface PaymentResult {
  id: string;
  number: number;
  receipt: string;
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
    options: { exchangeCredit?: boolean } = {},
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
    const settings = await tx.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    const balance = invoiceOwing(invoice);
    if (!balance.greaterThan(0)) throw refuse('NOTHING_TO_PAY', 'Nothing is owed on this invoice.');
    const amount = round2(input.amount);
    if (!amount.greaterThan(0)) throw refuse('AMOUNT_ZERO', 'Write the amount received.');
    if (input.pending && input.method !== 'ETRANSFER')
      throw refuse('PENDING_ETRANSFER_ONLY', 'Only an e-Transfer can wait for confirmation.');

    // Work out what is applied, change, rounding and overpayment (packages/core).
    let applied: ReturnType<typeof round2>;
    let cashRounding = round2('0');
    let change = round2('0');
    let overpayment = round2('0');
    let tendered: string | null = null;
    if (input.method === 'CASH') {
      const cashDue = settings.cashRoundingEnabled ? roundToNickel(balance) : balance;
      const handed = round2(input.tendered ?? input.amount);
      if (amount.greaterThanOrEqualTo(cashDue)) {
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
    // A walk-in leaves nothing owing: they may split it (card + cash, owner testing A3), the
    // screen stays on Take payment until the balance is 0, but an e-Transfer that is not in the
    // bank yet cannot stand for a walk-in's payment (it would leave the invoice owing).
    if (invoice.customer.type === 'WALK_IN' && input.pending && !options.exchangeCredit) {
      throw refuse(
        'WALK_IN_PAYS_IN_FULL',
        'A walk-in customer pays now: an e-Transfer must be in the bank. Choose a named customer to wait for it.',
      );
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
    });
  }

  /** A pending e-Transfer never arrived: void it (it never counted). Permission PAYMENT_CONFIRM. */
  async voidPending(paymentId: string, by: AuthContext) {
    return runInTransaction(this.prisma, async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment) throw new AppError('NOT_FOUND', 'Payment not found.', HttpStatus.NOT_FOUND);
      if (payment.status !== 'PENDING_VERIFICATION')
        throw refuse('NOT_PENDING', 'Only a pending e-Transfer can be marked as not received.');
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'VOID' } });
      await this.activity.log(
        {
          action: 'PAYMENT_VOIDED',
          userId: by.userId,
          workstationId: by.workstationId,
          entityType: 'Payment',
          entityId: payment.id,
          details: {
            receipt: `R-${payment.number}`,
            amount: payment.amount.toFixed(2),
            reason: 'e-Transfer not received',
          },
        },
        tx,
      );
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
