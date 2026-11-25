import { Decimal } from 'decimal.js';

/**
 * Money helpers. Never use JavaScript numbers for money: always Decimal.
 * Rounding is half-up (0.005 -> 0.01), as required by docs/calculations.md.
 */

/** A decimal.js constructor configured for this project (half-up rounding, high precision). */
export const Money = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Money = Decimal;

/** Anything that can be turned into money. Strings are preferred over numbers. */
export type MoneyInput = Decimal.Value;

/** Create a Decimal from a string, number or Decimal. */
export function money(value: MoneyInput): Decimal {
  return new Money(value);
}

/** Round half-up to 2 decimals (cents). */
export function round2(value: MoneyInput): Decimal {
  return money(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Round half-up to 4 decimals (average unit cost). */
export function round4(value: MoneyInput): Decimal {
  return money(value).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/** Format as a plain 2-decimal string, e.g. "1776.71". */
export function toMoneyString(value: MoneyInput): string {
  return round2(value).toFixed(2);
}
