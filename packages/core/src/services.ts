import type { Decimal } from 'decimal.js';
import { spreadBillDiscount } from './billDiscount.js';
import { check, checkQuantity } from './errors.js';
import { money, round2, sum, ZERO, type MoneyInput } from './money.js';

/**
 * calculations.md §20 — service lines (Assembly, Price adjustment …): no stock, no cost, no
 * discount of their own. Only a price adjustment may be below 0 (the API checks which service).
 */
export interface ServiceAmount {
  /** Quantity × price, before GST. Negative for a price taken off. */
  amount: MoneyInput;
  /** Does GST apply to it (snapshot of the service's setting)? */
  taxable: boolean;
}

/** quantity × unitPrice in cents; the price may be negative. */
export function serviceAmount(quantity: number, unitPrice: MoneyInput): Decimal {
  checkQuantity(quantity, 'Quantity', 1);
  check(money(unitPrice).decimalPlaces() <= 2, 'A service price must be in whole cents.');
  return round2(money(unitPrice).times(quantity));
}

const takenOff = (services: readonly ServiceAmount[]) =>
  sum(services.map((s) => money(s.amount)).filter((a) => a.isNegative())).negated();

/**
 * A price taken off (negative adjustment) is shared over the product lines like a bill discount
 * (§2), at most their total. Each share lowers what the line's pieces are worth when returned, so
 * a refund is never more than the customer paid. The printed lines and the totals do not change.
 */
export function priceReductionShares(
  lineTotals: readonly MoneyInput[],
  services: readonly ServiceAmount[],
): Decimal[] {
  const off = takenOff(services);
  const products = sum(lineTotals);
  const shared = off.greaterThan(products) ? products : off;
  if (shared.isZero()) return lineTotals.map(() => round2('0'));
  return spreadBillDiscount(lineTotals, shared);
}

/**
 * What the services are worth on the invoice after that sharing: this stays on the invoice when
 * the products are returned (a service is not returned), with the GST on its taxable part.
 *
 * @param absorbed Σ priceReductionShares: the part of the negative lines the products took
 */
export function servicesKept(
  services: readonly ServiceAmount[],
  absorbed: MoneyInput,
): { amount: Decimal; taxable: Decimal } {
  const amount = round2(sum(services.map((s) => s.amount)).plus(absorbed));
  const taxed = services.filter((s) => s.taxable);
  const taxedOff = takenOff(taxed);
  const back = taxedOff.lessThan(absorbed) ? taxedOff : money(absorbed);
  const taxable = round2(sum(taxed.map((s) => s.amount)).plus(back));
  return { amount, taxable: taxable.isNegative() ? round2(ZERO) : taxable };
}
