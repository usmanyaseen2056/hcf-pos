import type { Decimal } from 'decimal.js';
import { allocateProportionally, indexOfLargest } from './allocate.js';
import { CalculationError, check } from './errors.js';
import { money, round2, sum, type MoneyInput } from './money.js';

/**
 * calculations.md §2: spread a bill (order-level) discount over the product lines
 * (never the delivery charge) in proportion to each line's lineTotal. Each share is
 * round2; the rounding difference goes to the largest line. The shares add up
 * exactly to the bill discount and are stored per line in discountAmount.
 *
 * @param lineTotals product lines' totals after their own discounts
 * @returns one share per line, in the same order
 */
export function spreadBillDiscount(
  lineTotals: readonly MoneyInput[],
  billDiscount: MoneyInput,
): Decimal[] {
  const discount = money(billDiscount);
  check(lineTotals.length > 0, 'A bill discount needs at least one product line.');
  check(!discount.isNegative(), 'A bill discount must not be negative.');
  check(discount.decimalPlaces() <= 2, 'A bill discount must be in whole cents.');
  check(
    lineTotals.every((t) => !money(t).isNegative() && money(t).decimalPlaces() <= 2),
    'Line totals must be whole cents and not negative.',
  );

  const linesSum = sum(lineTotals);
  if (discount.greaterThan(linesSum)) {
    throw new CalculationError(
      'BILL_DISCOUNT_EXCEEDS_LINES',
      `The bill discount (${discount.toFixed(2)}) is bigger than the items (${linesSum.toFixed(2)}).`,
    );
  }
  if (discount.isZero()) return lineTotals.map(() => round2('0'));

  return allocateProportionally({
    total: discount,
    weights: lineTotals,
    remainderIndex: indexOfLargest(lineTotals),
    capAtWeights: true,
  });
}
