import { Decimal } from 'decimal.js';

/**
 * Money helpers. Never use JavaScript numbers for money: always a Decimal.
 *
 * `Money` is a private decimal.js constructor (Decimal.clone) with half-up rounding,
 * so this package never changes the global Decimal settings of whoever imports it.
 */
export const Money = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

/** A money value or percentage. Strings ("349.00") or Decimals — never JavaScript numbers. */
export type MoneyInput = string | Decimal;

export const ZERO: Decimal = new Money(0);

/** Turn a string or Decimal into a Decimal of this package. */
export function money(value: MoneyInput): Decimal {
  return new Money(value);
}

/** Round half-up to 2 decimals (cents): 84.605 → 84.61. */
export function round2(value: MoneyInput): Decimal {
  return money(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Round half-up to 4 decimals (average unit cost). */
export function round4(value: MoneyInput): Decimal {
  return money(value).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/** Round up to the next cent: 411.7647 → 411.77 (used for the lowest allowed price). */
export function ceilCents(value: MoneyInput): Decimal {
  return money(value).toDecimalPlaces(2, Decimal.ROUND_CEIL);
}

/** `pct` percent of `amount`, rounded half-up to cents: percentOf("1692.10", "5") = 84.61. */
export function percentOf(amount: MoneyInput, pct: MoneyInput): Decimal {
  return round2(money(amount).times(pct).dividedBy(100));
}

/** Add up money values exactly. */
export function sum(values: readonly MoneyInput[]): Decimal {
  return values.reduce<Decimal>((total, value) => total.plus(value), ZERO);
}

/** Plain 2-decimal string for storage and APIs, e.g. "1776.71". */
export function toMoneyString(value: MoneyInput): string {
  return round2(value).toFixed(2);
}

/**
 * Format for people: formatMoney("1776.71") = "$1,776.71".
 * The locale comes from the shop's settings (default en-CA); the amount is passed to
 * Intl as an exact decimal string, never as a JavaScript number.
 */
export function formatMoney(value: MoneyInput, locale = 'en-CA'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'CAD' }).format(
    toMoneyString(value) as Intl.StringNumericLiteral,
  );
}
