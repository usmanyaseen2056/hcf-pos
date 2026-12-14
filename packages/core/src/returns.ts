import type { Decimal } from 'decimal.js';
import { allocateProportionally, indexOfLargest } from './allocate.js';
import { CalculationError, check, checkQuantity } from './errors.js';
import { money, percentOf, round2, sum, type MoneyInput } from './money.js';

/** One sold piece (InvoiceLineComponent) on the invoice. */
export interface ReturnComponent {
  /** allocatedAmount saved on the invoice. */
  allocatedAmount: MoneyInput;
  /** Total units of this piece on the line. */
  quantity: number;
  /** Units already returned on earlier credit notes. */
  returnedQuantity: number;
  /** Money already refunded for this piece on earlier credit notes. */
  refundedAmount: MoneyInput;
  /** Units returned on this credit note (0 if not part of it). */
  returnQuantity: number;
}

export interface CreditNoteInput {
  invoice: {
    /** Snapshot of the invoice's GST rate in percent. */
    taxRatePct: MoneyInput;
    /** The invoice's taxTotal. */
    taxTotal: MoneyInput;
    deliveryCharge: MoneyInput;
    /** What the service lines are worth on the invoice (§20 servicesKept), if it has any. */
    services?: { amount: MoneyInput; taxable: MoneyInput };
  };
  /** EVERY piece on the invoice, including those not being returned now. */
  components: readonly ReturnComponent[];
  /** GST already given back on earlier credit notes for this invoice. */
  taxAlreadyCredited: MoneyInput;
  /** Whether an earlier credit note already refunded the delivery charge. */
  deliveryAlreadyRefunded: boolean;
  /** Refund the delivery charge on this note too (default false — shop policy). */
  refundDelivery?: boolean;
  /** Credit the services too: only when the whole order is cancelled (a service is not returned). */
  refundServices?: boolean;
}

export interface CreditNoteResult {
  /** Refund per component, same order as the input (0 for pieces not returned). */
  componentAmounts: Decimal[];
  /** Delivery charge refunded on this note (0 unless refundDelivery). */
  deliveryRefund: Decimal;
  /** Services credited on this note (0 unless refundServices). */
  servicesRefund: Decimal;
  /** Amount before GST. */
  subtotal: Decimal;
  taxTotal: Decimal;
  total: Decimal;
  /** True when this note returns every piece still open (the last-return rule applied). */
  isLastReturn: boolean;
  /**
   * False when the whole return is worth 0.00 (e.g. a free item): the stock still comes back
   * and the pieces count as returned, but no credit note is created (a credit note's total must
   * be more than 0.00).
   */
  creditNoteNeeded: boolean;
}

/**
 * calculations.md §7 — a credit note for returned pieces.
 *
 *   refund amount = min(round2(allocatedAmount × qtyReturned / componentQty),
 *                       allocatedAmount − already refunded for that piece)
 *   refund GST    = round2(note amount × invoice.taxRatePct / 100)   — once per note
 *
 * When the last units of a piece come back, its refund is whatever of its allocatedAmount
 * is still unrefunded, so each piece's refunds add up exactly to its allocatedAmount and no
 * refund is ever negative.
 *
 * GST never over-credits: note GST = min(round2(amount × rate), GST not yet credited), so no
 * note's GST is ever below 0 and the credited GST can never exceed the invoice's GST.
 *
 * Last-return rule: when this note returns every piece still open on the invoice, its GST is
 * the invoice's remaining GST (taxTotal − GST already credited), so the totals reconcile.
 * If the delivery charge is not refunded (the default), the delivery's own GST,
 * round2(delivery × rate), stays on the invoice — and is kept back from every earlier note too:
 *   GST not yet credited = taxTotal − GST already credited − round2(delivery × rate)
 */
export function creditNote(input: CreditNoteInput): CreditNoteResult {
  const ratePct = money(input.invoice.taxRatePct);
  const deliveryCharge = round2(input.invoice.deliveryCharge);
  const refundDelivery = input.refundDelivery ?? false;
  const services = input.invoice.services;
  check(input.components.length > 0 || services !== undefined, 'The invoice has no pieces.');
  check(!deliveryCharge.isNegative(), 'The delivery charge must not be negative.');

  const componentAmounts = input.components.map((c) => {
    checkQuantity(c.quantity, 'Piece quantity', 1);
    checkQuantity(c.returnedQuantity, 'Returned quantity');
    checkQuantity(c.returnQuantity, 'Return quantity');
    if (c.returnedQuantity + c.returnQuantity > c.quantity) {
      throw new CalculationError(
        'RETURN_EXCEEDS_SOLD',
        'Cannot return more pieces than were sold.',
      );
    }
    const allocated = money(c.allocatedAmount);
    const notYetRefunded = round2(allocated.minus(c.refundedAmount));
    check(
      !money(c.refundedAmount).isNegative() && !notYetRefunded.isNegative(),
      'A piece cannot have been refunded more than its allocated amount.',
    );
    if (c.returnQuantity === 0) return round2('0');
    // Last units: whatever is still unrefunded. Otherwise the formula, but never more than is
    // left — rounding each partial return up must not overshoot the piece's allocated amount.
    if (c.returnedQuantity + c.returnQuantity === c.quantity) return notYetRefunded;
    const byFormula = round2(allocated.times(c.returnQuantity).dividedBy(c.quantity));
    return byFormula.greaterThan(notYetRefunded) ? notYetRefunded : byFormula;
  });

  if (refundDelivery && input.deliveryAlreadyRefunded) {
    throw new CalculationError(
      'DELIVERY_ALREADY_REFUNDED',
      'The delivery charge was already refunded.',
    );
  }
  const deliveryRefund = refundDelivery ? deliveryCharge : round2('0');
  const servicesRefund = services && input.refundServices ? round2(services.amount) : round2('0');
  const returnsSomething =
    input.components.some((c) => c.returnQuantity > 0) ||
    deliveryRefund.greaterThan(0) ||
    servicesRefund.greaterThan(0);
  if (!returnsSomething)
    throw new CalculationError('NOTHING_TO_RETURN', 'Choose something to return.');

  const subtotal = sum(componentAmounts).plus(deliveryRefund).plus(servicesRefund);
  const isLastReturn = input.components.every(
    (c) => c.returnedQuantity + c.returnQuantity === c.quantity,
  );

  // GST still available to credit for the pieces. While the delivery charge stays unrefunded,
  // its own GST is kept back for it, so a later note can never be pushed below 0. The same for
  // the services (§20), which stay on the invoice.
  const deliveryStaysOpen =
    deliveryCharge.greaterThan(0) && !input.deliveryAlreadyRefunded && !refundDelivery;
  const staysTaxable = sum([
    deliveryStaysOpen ? deliveryCharge : '0',
    services && !input.refundServices ? services.taxable : '0',
  ]);
  const reservedTax = percentOf(staysTaxable, ratePct);
  const available = round2(
    money(input.invoice.taxTotal).minus(input.taxAlreadyCredited).minus(reservedTax),
  );
  check(!available.isNegative(), 'More GST was already credited than the invoice has.');

  // Last return: all remaining GST. Otherwise round2(amount × rate), never more than is left.
  const ownTax = percentOf(subtotal, ratePct);
  const taxTotal = isLastReturn || ownTax.greaterThan(available) ? available : ownTax;
  const total = subtotal.plus(taxTotal);
  return {
    componentAmounts,
    deliveryRefund,
    servicesRefund,
    subtotal,
    taxTotal,
    total,
    isLastReturn,
    creditNoteNeeded: total.greaterThan(0),
  };
}

/**
 * calculations.md §7 — each credit-note row's share of the note's GST, so the rows add up exactly to
 * the note's totals. Rows without GST get 0.00; a row below zero (a price taken off) gets its own
 * share below zero; the rounding difference goes to the largest row.
 */
export function creditNoteRowTax(
  rows: readonly { amount: MoneyInput; taxable: boolean }[],
  taxTotal: MoneyInput,
): Decimal[] {
  const tax = money(taxTotal);
  const weights = rows.map((r) => (r.taxable ? money(r.amount) : money('0')));
  const base = sum(weights);
  if (tax.isZero() || !base.greaterThan(0)) return rows.map(() => round2('0'));
  const below = weights.map((w) =>
    w.isNegative() ? round2(tax.times(w).dividedBy(base)) : round2('0'),
  );
  const positive = weights.map((w) => (w.isNegative() ? money('0') : w));
  const shares = allocateProportionally({
    total: tax.minus(sum(below)),
    weights: positive,
    remainderIndex: indexOfLargest(positive),
  });
  return shares.map((s, i) => s.plus(below[i]!));
}

export interface ExchangeResult {
  /** The customer pays this (0 if the credit is larger). */
  customerPays: Decimal;
  /** Refund or store credit owed to the customer (0 if they pay). */
  refundDue: Decimal;
}

/**
 * calculations.md §8 — customer pays = new items total (incl. GST) − credit note total.
 * A negative difference is refunded or given as store credit.
 */
export function exchangeDifference(
  newItemsTotal: MoneyInput,
  creditNoteTotal: MoneyInput,
): ExchangeResult {
  const difference = round2(money(newItemsTotal).minus(creditNoteTotal));
  const zero = round2('0');
  return difference.isNegative()
    ? { customerPays: zero, refundDue: difference.negated() }
    : { customerPays: difference, refundDue: zero };
}
