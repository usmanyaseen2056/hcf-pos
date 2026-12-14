import type { Decimal } from 'decimal.js';
import { roundToNickel, type PaymentMethod } from './cash.js';
import { check } from './errors.js';
import { money, round2, sum, type MoneyInput } from './money.js';

/** The ways money can go back the same way it came. Finance and store credit never can. */
export const REFUNDABLE_METHODS = ['CARD', 'ETRANSFER', 'CASH'] as const;
export type RefundableMethod = (typeof REFUNDABLE_METHODS)[number];

export interface CancelRefundRow {
  method: RefundableMethod;
  /** What was paid on the invoice by this method. */
  paid: Decimal;
  /** Cash only: paid out − paid (+ or −, §4). */
  cashRounding: Decimal;
  /** What is handed back: paid + cashRounding. */
  refund: Decimal;
}

export interface CancelRefund {
  refunds: CancelRefundRow[];
  /** The rest of what was paid: kept as the customer's store credit. */
  storeCredit: Decimal;
}

/**
 * calculations.md §21 — the money paid on a cancelled order goes back the way it was paid: each
 * method at most what was paid by it, cash rounded to 5¢. Everything else (Finance, store credit, or
 * all of it when the Owner chooses so) becomes store credit.
 */
export function cancelRefund(input: {
  /** The confirmed amounts applied to the invoice. */
  payments: readonly { method: PaymentMethod; amount: MoneyInput }[];
  /** The Owner's choice: nothing handed back. */
  allToStoreCredit?: boolean;
}): CancelRefund {
  check(
    input.payments.every((p) => !money(p.amount).isNegative()),
    'Payment amounts must not be negative.',
  );
  const refunds = REFUNDABLE_METHODS.map((method) => {
    const paid = round2(
      sum(input.payments.filter((p) => p.method === method).map((p) => p.amount)),
    );
    const refund = method === 'CASH' ? roundToNickel(paid) : paid;
    return { method, paid, cashRounding: refund.minus(paid), refund };
    // 1-2¢ in cash rounds to nothing: it stays as store credit instead.
  }).filter((r) => !input.allToStoreCredit && r.refund.greaterThan(0));
  const total = sum(input.payments.map((p) => p.amount));
  return { refunds, storeCredit: round2(total.minus(sum(refunds.map((r) => r.paid)))) };
}
