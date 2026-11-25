import type { Decimal } from 'decimal.js';
import { CalculationError, check } from './errors.js';
import { money, round2, type MoneyInput } from './money.js';

/** Same names as the PaymentMethod enum in the database. */
export type PaymentMethod = 'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT';

/** calculations.md §4: nearest 0.05, half-up — cashDue = round(balance × 20) / 20. */
export function roundToNickel(amount: MoneyInput): Decimal {
  return round2(money(amount).times(20).toDecimalPlaces(0).dividedBy(20));
}

export interface PaymentInput {
  method: PaymentMethod;
  /** What is still owed on the invoice(s). */
  balance: MoneyInput;
  /** Money handed over (cash) or charged (card / e-Transfer / store credit). */
  tendered: MoneyInput;
  /** Business setting cashRoundingEnabled (default true). */
  cashRoundingEnabled?: boolean;
}

export interface PaymentResult {
  /** What the customer must pay to settle in full (cash is rounded to 0.05). */
  amountDue: Decimal;
  /** Payment.amount: value applied to the invoice balance. */
  amount: Decimal;
  /** Payment.cashRounding: + or −, CASH only, only when cash settles the balance. */
  cashRounding: Decimal;
  /** Cash change to hand back. */
  change: Decimal;
  /** Paid above the balance by a non-cash method → becomes store credit. */
  overpayment: Decimal;
  /** True when this payment clears the balance. */
  settles: boolean;
}

/**
 * calculations.md §4 — cash rounding applies only when the method is CASH **and** the
 * cash settles the whole remaining balance. A partial cash payment is never rounded.
 * The invoice and its GST never change; the difference is recorded in cashRounding.
 */
export function takePayment(input: PaymentInput): PaymentResult {
  const balance = money(input.balance);
  const tendered = money(input.tendered);
  check(
    balance.decimalPlaces() <= 2 && tendered.decimalPlaces() <= 2,
    'Amounts must be in whole cents.',
  );
  check(!tendered.isNegative(), 'The amount paid must not be negative.');
  if (!balance.greaterThan(0))
    throw new CalculationError('NOTHING_TO_PAY', 'Nothing is owed on this invoice.');

  const zero = round2('0');
  if (input.method === 'CASH') {
    const amountDue =
      input.cashRoundingEnabled === false ? round2(balance) : roundToNickel(balance);
    if (tendered.greaterThanOrEqualTo(amountDue)) {
      return {
        amountDue,
        amount: round2(balance),
        cashRounding: amountDue.minus(balance),
        change: tendered.minus(amountDue),
        overpayment: zero,
        settles: true,
      };
    }
    return {
      amountDue,
      amount: round2(tendered),
      cashRounding: zero,
      change: zero,
      overpayment: zero,
      settles: false,
    };
  }

  const amount = tendered.lessThan(balance) ? tendered : balance;
  return {
    amountDue: round2(balance),
    amount: round2(amount),
    cashRounding: zero,
    change: zero,
    overpayment: tendered.minus(amount),
    settles: tendered.greaterThanOrEqualTo(balance),
  };
}
