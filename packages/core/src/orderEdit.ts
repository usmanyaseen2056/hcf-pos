/**
 * calculations.md §23 — "Edit order" (client 2026-12-29): where the money of an order edit goes.
 *
 * The pieces taken off make one credit note per invoice they were on (§22 amounts). For each of
 * those invoices, in the order given (oldest first):
 *   to the balance = min(credit, balance still owed on that invoice)        (Q3: old balance first)
 *   back           = credit − to the balance
 *   used           = min(back, what the new invoice still needs)            (pays the new invoice)
 *   left           = back − used → goes back as in §22 (store credit, e-Transfer, card, cash last
 *                    to 5¢; a Finance sale or the Owner's choice: all store credit, exact)
 * The customer then pays: new invoice total − Σ used.
 */
import { Decimal } from 'decimal.js';
import { partialCancelRefund, type CancelRefund } from './cancelRefund.js';
import type { PaymentMethod } from './cash.js';
import { check } from './errors.js';
import { money, round2, sum, type MoneyInput } from './money.js';

export interface OrderEditSource {
  /** The credit note total for the pieces taken off this invoice (0 when none). */
  credit: MoneyInput;
  /** What is still owed on this invoice before the edit. */
  owing: MoneyInput;
  /** Per method used on this invoice: what can still go back by it (paid − already given back). */
  available: readonly { method: PaymentMethod; amount: MoneyInput }[];
  /** A Finance-locked invoice (§19, also when its money came from a Finance sale): store credit only. */
  allToStoreCredit?: boolean;
}

export interface OrderEditSourceMoney {
  toBalance: Decimal;
  back: Decimal;
  /** Part of `back` that pays the new invoice (as store credit used at once). */
  used: Decimal;
  /** What is left of `back`, given back as in §22. */
  refund: CancelRefund;
}

export interface OrderEditMoney {
  sources: OrderEditSourceMoney[];
  /** Σ used: the credit that pays the new invoice. */
  creditUsed: Decimal;
  /** New invoice total − credit used: what the customer still pays. */
  toPay: Decimal;
  /** Σ left: what goes back to the customer (refunds + store credit). */
  backTotal: Decimal;
}

export function orderEditMoney(input: {
  sources: readonly OrderEditSource[];
  /** The new invoice total incl. GST (0 when the edit only takes pieces off). */
  newTotal: MoneyInput;
  /** The Owner's choice: everything left as store credit. */
  allToStoreCredit?: boolean;
}): OrderEditMoney {
  const newTotal = round2(input.newTotal);
  check(!newTotal.isNegative(), 'The new invoice total must not be negative.');
  let need = newTotal;
  const sources = input.sources.map((s) => {
    const credit = round2(s.credit);
    const owing = round2(s.owing);
    check(!credit.isNegative() && !owing.isNegative(), 'Credit and balance must not be negative.');
    const toBalance = Decimal.min(credit, owing);
    const back = round2(credit.minus(toBalance));
    const used = Decimal.min(back, need);
    need = round2(need.minus(used));
    const refund = partialCancelRefund({
      amount: back.minus(used),
      available: s.available,
      ...(input.allToStoreCredit || s.allToStoreCredit ? { allToStoreCredit: true } : {}),
    });
    return { toBalance: round2(toBalance), back, used: round2(used), refund };
  });
  const creditUsed = round2(sum(sources.map((s) => s.used)));
  return {
    sources,
    creditUsed,
    toPay: round2(newTotal.minus(creditUsed)),
    backTotal: round2(sum(sources.map((s) => money(s.back).minus(s.used)))),
  };
}
