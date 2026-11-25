import type { Decimal } from 'decimal.js';
import { check, checkQuantity } from './errors.js';
import { money, round4, type MoneyInput } from './money.js';

export interface ReceiptInput {
  /** Sellable units on hand across all locations before the receipt. */
  onHandAll: number;
  /** Current average unit cost (4 decimals). */
  oldAvgCost: MoneyInput;
  /** Units received. */
  receivedQuantity: number;
  /** Purchase cost per unit on this receipt. */
  unitCost: MoneyInput;
}

/**
 * calculations.md §10 — weighted average cost after a goods receipt:
 *   newAvg = round4((onHandAll × oldAvg + q × c) / (onHandAll + q))
 */
export function weightedAverageCost(input: ReceiptInput): Decimal {
  checkQuantity(input.onHandAll, 'On-hand quantity');
  checkQuantity(input.receivedQuantity, 'Received quantity', 1);
  check(
    !money(input.oldAvgCost).isNegative() && !money(input.unitCost).isNegative(),
    'Costs must not be negative.',
  );
  const value = money(input.oldAvgCost)
    .times(input.onHandAll)
    .plus(money(input.unitCost).times(input.receivedQuantity));
  return round4(value.dividedBy(input.onHandAll + input.receivedQuantity));
}
