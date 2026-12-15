import type { Decimal } from 'decimal.js';
import { CalculationError, check } from './errors.js';
import { money, percentOf, round2, sum, type MoneyInput } from './money.js';
import type { ServiceAmount } from './services.js';

export interface TotalsLine {
  lineGross: MoneyInput;
  /** All discount on the line: its own discount plus its share of any bill discount. */
  discountAmount: MoneyInput;
  /** Every product is taxable. An exempt product (false) is refused until the accountant decides. */
  taxable?: boolean;
}

export interface TotalsInput {
  lines: readonly TotalsLine[];
  /** Service lines (§20): their amount may be negative, and each says if GST applies. */
  services?: readonly ServiceAmount[];
  deliveryCharge?: MoneyInput;
  /** GST rate in percent, e.g. "5" — snapshotted on the document. */
  taxRatePct: MoneyInput;
}

export interface Totals {
  itemsTotal: Decimal;
  discountTotal: Decimal;
  deliveryCharge: Decimal;
  subtotal: Decimal;
  /** The part of the subtotal GST is charged on (all of it unless a service has no GST). */
  taxableBase: Decimal;
  taxTotal: Decimal;
  total: Decimal;
}

/**
 * calculations.md §3 (used for invoices, estimates, quotations and exchanges):
 *   itemsTotal    = Σ lineGross + Σ services (§20)
 *   discountTotal = Σ discountAmount
 *   subtotal      = itemsTotal − discountTotal + deliveryCharge  
 *   taxableBase   = subtotal − services without GST               (never below 0)
 *   taxTotal      = round2(taxableBase × ratePct / 100)           — once per document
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

  const services = input.services ?? [];
  const itemsTotal = round2(
    sum([...input.lines.map((l) => l.lineGross), ...services.map((s) => s.amount)]),
  );
  const discountTotal = round2(sum(input.lines.map((l) => l.discountAmount)));
  // The delivery charge is not for a price adjustment to use up: it can be refunded on its own.
  if (itemsTotal.lessThan(discountTotal))
    throw new CalculationError(
      'TOTAL_BELOW_ZERO',
      'The price adjustment is bigger than the items: the total cannot go below $0.',
    );
  const subtotal = itemsTotal.minus(discountTotal).plus(deliveryCharge);
  const base = subtotal.minus(sum(services.filter((s) => !s.taxable).map((s) => s.amount)));
  const taxableBase = base.isNegative() ? round2('0') : base;
  const taxTotal = percentOf(taxableBase, ratePct);
  return {
    itemsTotal,
    discountTotal,
    deliveryCharge,
    subtotal,
    taxableBase,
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
