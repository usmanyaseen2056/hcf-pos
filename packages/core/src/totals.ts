import type { Decimal } from 'decimal.js';
import { CalculationError, check } from './errors.js';
import { money, percentOf, round2, sum, type MoneyInput } from './money.js';

export interface TotalsLine {
  lineGross: MoneyInput;
  /** All discount on the line: its own discount plus its share of any bill discount. */
  discountAmount: MoneyInput;
  /** Every line is taxable for now. An exempt line (false) is refused until the accountant decides. */
  taxable?: boolean;
}

export interface TotalsInput {
  lines: readonly TotalsLine[];
  deliveryCharge?: MoneyInput;
  /** GST rate in percent, e.g. "5" — snapshotted on the document. */
  taxRatePct: MoneyInput;
}

export interface Totals {
  itemsTotal: Decimal;
  discountTotal: Decimal;
  deliveryCharge: Decimal;
  subtotal: Decimal;
  taxTotal: Decimal;
  total: Decimal;
}

/**
 * calculations.md §3 (used for invoices, estimates, quotations and exchanges):
 *   itemsTotal    = Σ lineGross
 *   discountTotal = Σ discountAmount
 *   subtotal      = itemsTotal − discountTotal + deliveryCharge   (taxable base)
 *   taxTotal      = round2(subtotal × ratePct / 100)              — once per document
 *   total         = subtotal + taxTotal
 */
export function documentTotals(input: TotalsInput): Totals {
  if (input.lines.some((line) => line.taxable === false)) {
    throw new CalculationError(
      'TAX_EXEMPT_NOT_SUPPORTED',
      'Tax-exempt items are not supported yet. Every item must be taxable (GST).',
    );
  }
  const ratePct = money(input.taxRatePct);
  check(
    !ratePct.isNegative() && ratePct.lessThan(100),
    'The tax rate must be between 0% and 100%.',
  );
  const deliveryCharge = round2(input.deliveryCharge ?? '0');
  check(!deliveryCharge.isNegative(), 'The delivery charge must not be negative.');
  for (const line of input.lines) {
    check(
      !money(line.lineGross).isNegative() && !money(line.discountAmount).isNegative(),
      'Line amounts must not be negative.',
    );
    check(
      money(line.discountAmount).lessThanOrEqualTo(line.lineGross),
      'A line discount cannot be bigger than the line.',
    );
  }

  const itemsTotal = round2(sum(input.lines.map((l) => l.lineGross)));
  const discountTotal = round2(sum(input.lines.map((l) => l.discountAmount)));
  const subtotal = itemsTotal.minus(discountTotal).plus(deliveryCharge);
  const taxTotal = percentOf(subtotal, ratePct);
  return {
    itemsTotal,
    discountTotal,
    deliveryCharge,
    subtotal,
    taxTotal,
    total: subtotal.plus(taxTotal),
  };
}

export interface TaxRateRow {
  ratePct: MoneyInput;
  /** Shop-local date "YYYY-MM-DD" (first day the rate applies). */
  effectiveFrom: string;
  /** Last day the rate applies ("YYYY-MM-DD"), or null/undefined if still current. */
  effectiveTo?: string | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * calculations.md §3.4: the GST rate in force on the document's date (shop-local
 * "YYYY-MM-DD"). When rates overlap, the one that started most recently wins.
 */
export function taxRateOn(rates: readonly TaxRateRow[], documentDate: string): Decimal {
  check(ISO_DATE.test(documentDate), 'The document date must look like YYYY-MM-DD.');
  const matches = rates.filter((rate) => {
    check(ISO_DATE.test(rate.effectiveFrom), 'Tax rate dates must look like YYYY-MM-DD.');
    return (
      rate.effectiveFrom <= documentDate && (!rate.effectiveTo || documentDate <= rate.effectiveTo)
    );
  });
  const latest = matches.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  if (!latest) {
    throw new CalculationError(
      'NO_TAX_RATE_FOR_DATE',
      `No GST rate is set up for ${documentDate}.`,
    );
  }
  return money(latest.ratePct);
}
