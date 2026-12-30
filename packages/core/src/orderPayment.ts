import type { Decimal } from 'decimal.js';
import { roundToNickel, type PaymentMethod } from './cash.js';
import { CalculationError, check } from './errors.js';
import { money, round2, type MoneyInput } from './money.js';

/**
 * calculations.md §24 — one payment collected on a delivery that carries pieces of several
 * invoices of the same (edited) order (owner 2026-12-30). It is split across the invoices oldest
 * first, each up to its balance. Cash is rounded to 5¢ only when it settles everything still owed
 * on those invoices, and only once: the rounding sits on the last invoice it settles (§4). Card /
 * e-Transfer above the total becomes store credit; a smaller payment fills the oldest invoices first.
 */
export interface OrderPaymentInput {
  method: PaymentMethod;
  /** What is still owed on each invoice, oldest first. */
  balances: readonly MoneyInput[];
  /** The amount collected towards the invoices (cash: what was typed). */
  amount: MoneyInput;
  /** Cash only: the money handed over (default: the amount). */
  tendered?: MoneyInput | null;
  /** Business setting cashRoundingEnabled (default true). */
  cashRoundingEnabled?: boolean;
}

export interface OrderPaymentPart {
  /** Applied to this invoice's balance (Payment.amount of its part). */
  applied: Decimal;
  /** Cash rounding recorded on this part (only the last invoice settled by cash). */
  cashRounding: Decimal;
}

export interface OrderPaymentResult {
  /** Still owed on all the invoices together. */
  total: Decimal;
  /** What settles everything: the total, rounded to 5¢ for cash. */
  amountDue: Decimal;
  /** One part per invoice, in the same order (applied 0.00 when the payment does not reach it). */
  parts: OrderPaymentPart[];
  cashRounding: Decimal;
  change: Decimal;
  /** Card / e-Transfer above the total → store credit. */
  overpayment: Decimal;
  /** True when every invoice is paid in full. */
  settles: boolean;
}

export function orderPayment(input: OrderPaymentInput): OrderPaymentResult {
  const balances = input.balances.map((b) => money(b));
  const amount = money(input.amount);
  check(
    balances.every((b) => b.decimalPlaces() <= 2 && !b.isNegative()) && amount.decimalPlaces() <= 2,
    'Amounts must be whole cents and not negative.',
  );
  check(amount.greaterThan(0), 'Write the amount received.');
  const total = round2(balances.reduce((t, b) => t.plus(b), money('0')));
  if (!total.greaterThan(0))
    throw new CalculationError('NOTHING_TO_PAY', 'Nothing is owed on these invoices.');
  const zero = round2('0');
  const fill = (value: Decimal) => {
    let left = value;
    return balances.map((b) => {
      const applied = round2(left.lessThan(b) ? left : b);
      left = left.minus(applied);
      return { applied, cashRounding: zero };
    });
  };

  if (input.method === 'CASH') {
    const amountDue = input.cashRoundingEnabled === false ? total : roundToNickel(total);
    const handed = money(input.tendered ?? amount);
    if (amount.greaterThanOrEqualTo(amountDue) || amount.greaterThanOrEqualTo(total)) {
      if (handed.lessThan(amountDue))
        throw new CalculationError(
          'PAYMENT_EXCEEDS_OWED',
          `Cash due is ${amountDue.toFixed(2)}: the customer gave ${handed.toFixed(2)}.`,
        );
      const parts = fill(total);
      const last = balances.map((b) => b.greaterThan(0)).lastIndexOf(true);
      const cashRounding = round2(amountDue.minus(total));
      parts[last] = { ...parts[last]!, cashRounding };
      return {
        total,
        amountDue,
        parts,
        cashRounding,
        change: round2(handed.minus(amountDue)),
        overpayment: zero,
        settles: true,
      };
    }
    // Partial cash: never rounded (§4); the oldest invoices first.
    check(handed.greaterThanOrEqualTo(amount), 'The cash handed over is less than the amount.');
    return {
      total,
      amountDue,
      parts: fill(amount),
      cashRounding: zero,
      change: round2(handed.minus(amount)),
      overpayment: zero,
      settles: false,
    };
  }

  const applied = amount.lessThan(total) ? amount : total;
  return {
    total,
    amountDue: total,
    parts: fill(applied),
    cashRounding: zero,
    change: zero,
    overpayment: round2(amount.minus(applied)),
    settles: amount.greaterThanOrEqualTo(total),
  };
}
