import type { Decimal } from 'decimal.js';
import { CalculationError, check } from './errors.js';
import { money, round2, type MoneyInput } from './money.js';

/** Same names as the PaymentMethod enum in the database. */
export type PaymentMethod = 'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT' | 'FINANCE';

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

export interface SplitRowInput {
  method: PaymentMethod;
  /** The amount for this method. For cash: the cash handed over (change is worked out). */
  amount: MoneyInput;
}

export interface SplitRowResult {
  method: PaymentMethod;
  /** Payment.amount: value applied to the invoice balance. */
  amount: Decimal;
  /** CASH only, only when the cash pays everything left after the other rows. */
  cashRounding: Decimal;
  /** Cash handed over (CASH only, else null). */
  tendered: Decimal | null;
  change: Decimal;
}

export interface SplitResult {
  /** Same order as the rows given. */
  rows: SplitRowResult[];
  /** Still owed after all rows. */
  remaining: Decimal;
}

/**
 * calculations.md §19 — one confirm, several methods (split payment). Owner 2026-12-11:
 * - at most one CASH row; the other rows are taken first and cash counts last;
 * - cash is rounded to 5¢ (§4) only when it pays everything left after the other rows;
 * - no row may go above what is owed (a split never makes store credit; cash may give change);
 * - FINANCE is never rounded.
 */
export function splitPayment(input: {
  balance: MoneyInput;
  rows: SplitRowInput[];
  cashRoundingEnabled?: boolean;
}): SplitResult {
  const balance = money(input.balance);
  check(balance.decimalPlaces() <= 2, 'Amounts must be in whole cents.');
  if (!balance.greaterThan(0))
    throw new CalculationError('NOTHING_TO_PAY', 'Nothing is owed on this invoice.');
  check(input.rows.length > 0, 'Add at least one payment.');
  const amounts = input.rows.map((r) => money(r.amount));
  check(
    amounts.every((a) => a.greaterThan(0) && a.decimalPlaces() <= 2),
    'Every payment needs an amount above $0.00 in whole cents.',
  );
  check(
    input.rows.filter((r) => r.method === 'CASH').length <= 1,
    'Use one Cash row in a split payment.',
  );

  const zero = round2('0');
  const results: SplitRowResult[] = input.rows.map((r) => ({
    method: r.method,
    amount: zero,
    cashRounding: zero,
    tendered: null,
    change: zero,
  }));
  // The other methods first …
  let left = round2(balance);
  amounts.forEach((amount, i) => {
    if (input.rows[i]!.method === 'CASH') return;
    if (amount.greaterThan(left))
      throw new CalculationError(
        'PAYMENT_EXCEEDS_OWED',
        'The payments add up to more than what is owed.',
      );
    results[i]!.amount = round2(amount);
    left = left.minus(amount);
  });
  // … cash last.
  const cashAt = input.rows.findIndex((r) => r.method === 'CASH');
  if (cashAt >= 0) {
    if (!left.greaterThan(0))
      throw new CalculationError(
        'PAYMENT_EXCEEDS_OWED',
        'Nothing is left for the cash: the other payments already pay it all.',
      );
    const given = round2(amounts[cashAt]!);
    const cashDue = input.cashRoundingEnabled === false ? round2(left) : roundToNickel(left);
    const row = results[cashAt]!;
    row.tendered = given;
    if (given.equals(left)) {
      // The exact amount left typed in (e.g. 569.83): it means "cash pays the rest", so it is
      // rounded like any cash that settles the bill (§4, vector 19.7, reviewer 2026-12-12).
      row.amount = round2(left);
      row.cashRounding = cashDue.minus(left);
      row.tendered = cashDue;
      left = zero;
    } else if (given.greaterThanOrEqualTo(cashDue)) {
      // Cash pays everything left: rounded (§4), change for anything above.
      row.amount = round2(left);
      row.cashRounding = cashDue.minus(left);
      row.change = given.minus(cashDue);
      left = zero;
    } else if (given.greaterThanOrEqualTo(left)) {
      throw new CalculationError('INVALID_INPUT', `Cash due is ${cashDue.toFixed(2)} (to 5¢).`);
    } else {
      // Part of it in cash: never rounded (vector 4.11).
      row.amount = given;
      left = left.minus(given);
    }
  }
  return { rows: results, remaining: round2(left) };
}
