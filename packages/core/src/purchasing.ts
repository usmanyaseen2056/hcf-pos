import type { Decimal } from 'decimal.js';
import { CalculationError, check, checkQuantity } from './errors.js';
import { money, percentOf, round2, sum, type MoneyInput } from './money.js';

/** calculations.md §16 — purchase orders, supplier bills, payments, returns and credits. */

export interface PurchaseLine {
  quantity: number;
  /** Cost per unit before GST (2 decimals). */
  unitCost: MoneyInput;
}

export interface PurchaseTotals {
  subtotal: Decimal;
  gst: Decimal;
  total: Decimal;
}

const notNegative = (value: MoneyInput, name: string) =>
  check(!money(value).isNegative(), `${name} must not be negative.`);

/**
 * Subtotal = Σ quantity × unit cost; GST = round2(subtotal × rate), once for the whole document
 * (a purchase order, the pre-filled bill, a supplier return).
 */
export function purchaseTotals(lines: readonly PurchaseLine[], gstPct: MoneyInput): PurchaseTotals {
  notNegative(gstPct, 'GST rate');
  const subtotal = sum(
    lines.map((l) => {
      checkQuantity(l.quantity, 'Quantity');
      notNegative(l.unitCost, 'Unit cost');
      return round2(money(l.unitCost).times(l.quantity));
    }),
  );
  const gst = percentOf(subtotal, gstPct);
  return { subtotal, gst, total: subtotal.plus(gst) };
}

/**
 * A bill or supplier credit as typed from the supplier's paper: the GST is pre-filled by
 * purchaseTotals but may be changed to match. It may not be negative or more than the subtotal.
 */
export function documentTotal(subtotal: MoneyInput, gst: MoneyInput): Decimal {
  check(money(subtotal).greaterThan(0), 'The amount before GST must be more than 0.00.');
  notNegative(gst, 'GST');
  check(
    !money(gst).greaterThan(subtotal),
    'GST cannot be more than the amount before GST. Check the supplier paper.',
  );
  return round2(money(subtotal).plus(gst));
}

export type BillState = 'OPEN' | 'PARTIALLY_PAID' | 'PAID';

/** What is still to pay on a bill: total − paid − supplier credit applied. Never negative. */
export function billOpen(total: MoneyInput, paid: MoneyInput, credited: MoneyInput): Decimal {
  const open = money(total).minus(paid).minus(credited);
  check(!open.isNegative(), 'A bill cannot be paid or credited more than its total.');
  return open;
}

export function billState(total: MoneyInput, paid: MoneyInput, credited: MoneyInput): BillState {
  const open = billOpen(total, paid, credited);
  if (open.isZero()) return 'PAID';
  return money(paid).plus(credited).greaterThan(0) ? 'PARTIALLY_PAID' : 'OPEN';
}

export interface FillResult {
  /** The part that goes on each bill, in the order given (oldest first). */
  parts: Decimal[];
  /** What did not fit on any bill. */
  left: Decimal;
}

/** Share `amount` over the open amounts in the order given (oldest bill first). */
export function fillOldestFirst(amount: MoneyInput, open: readonly MoneyInput[]): FillResult {
  check(money(amount).greaterThan(0), 'The amount must be more than 0.00.');
  let left = money(amount);
  const parts = open.map((o) => {
    notNegative(o, 'Open amount');
    const part = left.lessThan(o) ? left : money(o);
    left = left.minus(part);
    return part;
  });
  return { parts, left };
}

/**
 * A supplier payment, shared over the ticked bills oldest first. It may not be more than what is
 * still owed on them (no deposits before go-live, owner 2026-12-02).
 */
export function allocateSupplierPayment(
  amount: MoneyInput,
  open: readonly MoneyInput[],
): Decimal[] {
  const { parts, left } = fillOldestFirst(amount, open);
  if (left.greaterThan(0)) {
    throw new CalculationError(
      'PAYMENT_EXCEEDS_OWED',
      `The payment is ${round2(left).toFixed(2)} more than what is owed on the chosen bills (${sum(open).toFixed(2)}).`,
    );
  }
  return parts;
}

/**
 * A supplier credit (from a return) goes on the chosen bill first, then on the other open bills,
 * oldest first; what is left stays as supplier credit for the next bill.
 */
export function applySupplierCredit(credit: MoneyInput, open: readonly MoneyInput[]): FillResult {
  return fillOldestFirst(credit, open);
}

export interface SupplierBalanceInput {
  bills: readonly MoneyInput[];
  payments: readonly MoneyInput[];
  credits: readonly MoneyInput[];
}

/** What we owe the supplier: bills − payments − return credits. Below 0 = the supplier owes us. */
export function supplierBalance(input: SupplierBalanceInput): Decimal {
  return sum(input.bills).minus(sum(input.payments)).minus(sum(input.credits));
}

export interface ReceiveInput {
  ordered: number;
  receivedBefore: number;
  good: number;
  damaged: number;
}

/**
 * Goods in against one purchase-order line: good + damaged may not be more than what is still to
 * come. Damaged units count as received (the supplier delivered them).
 */
export function checkReceive(input: ReceiveInput): { stillToCome: number } {
  checkQuantity(input.ordered, 'Ordered', 1);
  checkQuantity(input.receivedBefore, 'Received before');
  checkQuantity(input.good, 'Good units');
  checkQuantity(input.damaged, 'Damaged units');
  const open = input.ordered - input.receivedBefore;
  const now = input.good + input.damaged;
  if (now > open) {
    throw new CalculationError(
      'RECEIPT_EXCEEDS_ORDER',
      `Only ${open} still to come on this line (ordered ${input.ordered}, received ${input.receivedBefore}).`,
    );
  }
  return { stillToCome: open - now };
}
