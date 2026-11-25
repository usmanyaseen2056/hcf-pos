import type { Decimal } from 'decimal.js';
import { CalculationError, check, checkQuantity } from './errors.js';
import { money, percentOf, round2, type MoneyInput } from './money.js';

/** Same names as the DiscountType enum in the database. */
export type Discount =
  { type: 'PERCENT'; value: MoneyInput } | { type: 'AMOUNT'; value: MoneyInput };

export interface LineInput {
  quantity: number;
  unitPrice: MoneyInput;
  discount?: Discount | null;
}

export interface LineAmounts {
  lineGross: Decimal;
  discountAmount: Decimal;
  lineTotal: Decimal;
}

/**
 * calculations.md §1:
 *   lineGross      = round2(quantity × unitPrice)
 *   discountAmount = PERCENT: round2(lineGross × pct / 100)   AMOUNT: the amount (≤ lineGross)
 *   lineTotal      = lineGross − discountAmount   (before GST)
 */
export function lineAmounts(input: LineInput): LineAmounts {
  checkQuantity(input.quantity, 'Quantity', 1);
  const unitPrice = money(input.unitPrice);
  check(!unitPrice.isNegative(), 'Unit price must not be negative.');

  const lineGross = round2(unitPrice.times(input.quantity));
  const discountAmount = discountOn(lineGross, input.discount);
  return { lineGross, discountAmount, lineTotal: lineGross.minus(discountAmount) };
}

function discountOn(lineGross: Decimal, discount: Discount | null | undefined): Decimal {
  if (!discount) return round2('0');
  const value = money(discount.value);
  check(!value.isNegative(), 'A discount must not be negative.');

  if (discount.type === 'PERCENT') {
    check(value.lessThanOrEqualTo(100), 'A percentage discount cannot be more than 100%.');
    return percentOf(lineGross, value);
  }
  check(value.decimalPlaces() <= 2, 'A discount amount must be in whole cents.');
  if (value.greaterThan(lineGross)) {
    throw new CalculationError(
      'DISCOUNT_EXCEEDS_LINE',
      `The discount (${value.toFixed(2)}) is bigger than the line (${lineGross.toFixed(2)}).`,
    );
  }
  return round2(value);
}
