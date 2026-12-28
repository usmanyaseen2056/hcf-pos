import { Decimal } from 'decimal.js';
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
 * method at most what was paid by it, cash rounded to 5¢; the rest becomes store credit. All of it
 * becomes store credit on a Finance sale (as for returns, §19) or when the Owner chooses so.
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
  const allToStoreCredit =
    input.allToStoreCredit || input.payments.some((p) => p.method === 'FINANCE');
  const refunds = REFUNDABLE_METHODS.map((method) => {
    const paid = round2(
      sum(input.payments.filter((p) => p.method === method).map((p) => p.amount)),
    );
    const refund = method === 'CASH' ? roundToNickel(paid) : paid;
    return { method, paid, cashRounding: refund.minus(paid), refund };
    // 1-2¢ in cash rounds to nothing: it stays as store credit instead.
  }).filter((r) => !allToStoreCredit && r.refund.greaterThan(0));
  const total = sum(input.payments.map((p) => p.amount));
  return { refunds, storeCredit: round2(total.minus(sum(refunds.map((r) => r.paid)))) };
}

/** The order money goes back when only some pieces are cancelled (calculations §22, owner 2026-12-28). */
export const PARTIAL_REFUND_ORDER = ['STORE_CREDIT', 'ETRANSFER', 'CARD', 'CASH'] as const;

/**
 * calculations.md §22 — "Cancel some pieces": the part of the credit that is not used for the
 * balance still owed goes back the way it was paid, in a fixed order: what was paid by store credit
 * goes back as store credit, then e-Transfer, then card, each at most what can still go back by it,
 * then cash last (rounded to 5¢, §4; cash that rounds to 0.00 stays as store credit). A Finance sale
 * (any Finance payment), or the Owner's choice, puts all of it on store credit, exact, not rounded.
 * Anything no method can take any more also becomes store credit.
 */
export function partialCancelRefund(input: {
  /** What goes back to the customer (the credit note total − what lowered the balance). */
  amount: MoneyInput;
  /** Per method used on the invoice: what can still go back by it (paid − already given back). */
  available: readonly { method: PaymentMethod; amount: MoneyInput }[];
  /** The Owner's choice: nothing handed back. */
  allToStoreCredit?: boolean;
}): CancelRefund {
  const amount = round2(input.amount);
  check(!amount.isNegative(), 'The amount to give back must not be negative.');
  check(
    input.available.every((p) => !money(p.amount).isNegative()),
    'Payment amounts must not be negative.',
  );
  const finance = input.available.some(
    (p) => p.method === 'FINANCE' && money(p.amount).greaterThan(0),
  );
  if (input.allToStoreCredit || finance) return { refunds: [], storeCredit: amount };
  const left = (method: PaymentMethod) =>
    round2(sum(input.available.filter((p) => p.method === method).map((p) => p.amount)));
  let rest = amount;
  let storeCredit = round2('0');
  const refunds: CancelRefundRow[] = [];
  for (const method of PARTIAL_REFUND_ORDER) {
    const take = Decimal.min(rest, left(method));
    if (!take.greaterThan(0)) continue;
    rest = rest.minus(take);
    if (method === 'STORE_CREDIT') {
      storeCredit = storeCredit.plus(take);
      continue;
    }
    const refund = method === 'CASH' ? roundToNickel(take) : take;
    // 1-2¢ in cash rounds to nothing: it stays as store credit instead.
    if (!refund.greaterThan(0)) storeCredit = storeCredit.plus(take);
    else refunds.push({ method, paid: take, cashRounding: refund.minus(take), refund });
  }
  return { refunds, storeCredit: round2(storeCredit.plus(rest)) };
}
