import type { Decimal } from 'decimal.js';
import { check } from './errors.js';
import { money, round2, sum, type MoneyInput } from './money.js';

/** Same names as the PaymentStatus enum in the database. */
export type PaymentStatus = 'CONFIRMED' | 'PENDING_VERIFICATION' | 'VOID';

export interface BalanceInput {
  /** Invoice total (incl. GST). */
  total: MoneyInput;
  /** Total of credit notes against the invoice (incl. GST). */
  amountCredited: MoneyInput;
  /** Payments applied to this invoice. */
  payments: readonly { amount: MoneyInput; status: PaymentStatus }[];
}

export interface BalanceResult {
  /** Still owed (never below 0). */
  balance: Decimal;
  /** PENDING_VERIFICATION payments: shown, not counted until confirmed. */
  pending: Decimal;
  /** Confirmed money above what was owed → becomes the customer's store credit. */
  storeCredit: Decimal;
}

/**
 * calculations.md §13 — balance = total − amountCredited − Σ confirmed payments.
 * Pending e-Transfers are shown separately; void payments are ignored; an overpayment
 * becomes store credit.
 */
export function invoiceBalance(input: BalanceInput): BalanceResult {
  for (const payment of input.payments) {
    check(!money(payment.amount).isNegative(), 'Payment amounts must not be negative.');
  }
  const amountsWith = (status: PaymentStatus) =>
    sum(input.payments.filter((p) => p.status === status).map((p) => p.amount));

  const owing = round2(
    money(input.total).minus(input.amountCredited).minus(amountsWith('CONFIRMED')),
  );
  const zero = round2('0');
  return {
    balance: owing.isNegative() ? zero : owing,
    pending: round2(amountsWith('PENDING_VERIFICATION')),
    storeCredit: owing.isNegative() ? owing.negated() : zero,
  };
}
