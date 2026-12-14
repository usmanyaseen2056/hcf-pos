import { Decimal } from 'decimal.js';
import { check } from './errors.js';
import { money, round2, sum, type MoneyInput } from './money.js';

/**
 * calculations.md §17 (Phase 09, owner 2026-12-03): the GST inside an amount that includes GST.
 *   gst = round2(amountTotal × rate / (100 + rate))       27.35 at 5% → 1.30
 * The screen fills this in when "GST included" is ticked; staff may change it to match the receipt.
 */
export function gstIncluded(amountTotal: MoneyInput, ratePct: MoneyInput): Decimal {
  const total = money(amountTotal);
  const rate = money(ratePct);
  check(!total.isNegative(), 'The amount must not be negative.');
  check(!rate.isNegative(), 'The tax rate must not be negative.');
  return round2(total.times(rate).dividedBy(rate.plus(100)));
}

/**
 * An expense as saved: amount more than 0 (incl. GST), GST between 0 and the amount.
 * Returns the amount the shop really spent (net of the GST it can claim back) — §14.
 */
export function expenseNet(amountTotal: MoneyInput, gstAmount: MoneyInput): Decimal {
  const total = round2(amountTotal);
  const gst = round2(gstAmount);
  check(total.greaterThan(0), 'The amount must be more than zero.');
  check(!gst.isNegative(), 'The GST must not be negative.');
  check(!gst.greaterThan(total), 'The GST cannot be more than the amount.');
  return total.minus(gst);
}

export interface GstReportInput {
  /** GST on invoices issued in the period. */
  invoices: readonly MoneyInput[];
  /** GST given back on credit notes issued in the period. */
  creditNotes: readonly MoneyInput[];
  /** GST on supplier bills dated in the period. */
  supplierBills: readonly MoneyInput[];
  /** GST on supplier credits (returns to the supplier) in the period — lowers GST paid. */
  supplierCredits: readonly MoneyInput[];
  /** GST on expenses dated in the period that are not voided. */
  expenses: readonly MoneyInput[];
}

export interface GstReport {
  collected: Decimal;
  refunded: Decimal;
  paidOnPurchases: Decimal;
  paidOnExpenses: Decimal;
  /** paidOnPurchases + paidOnExpenses */
  paid: Decimal;
  /** collected − refunded − paid (below 0 = the shop gets money back). */
  net: Decimal;
}

/** calculations.md §17: net GST to remit = collected − refunded − paid. */
export function gstReport(input: GstReportInput): GstReport {
  const collected = round2(sum(input.invoices));
  const refunded = round2(sum(input.creditNotes));
  const paidOnPurchases = round2(sum(input.supplierBills).minus(sum(input.supplierCredits)));
  const paidOnExpenses = round2(sum(input.expenses));
  const paid = paidOnPurchases.plus(paidOnExpenses);
  return {
    collected,
    refunded,
    paidOnPurchases,
    paidOnExpenses,
    paid,
    net: collected.minus(refunded).minus(paid),
  };
}

/**
 * "▲ 8% vs last week": whole-percent change, half-up. null when there is nothing to compare with
 * (the earlier period was 0).
 */
export function changePct(current: MoneyInput, previous: MoneyInput): Decimal | null {
  const before = money(previous);
  if (before.isZero()) return null;
  return money(current)
    .minus(before)
    .dividedBy(before.abs())
    .times(100)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
}

export interface ChangeFigures {
  /** changePct as whole percent; null when there was nothing to compare with. */
  pct: string | null;
  current: string;
  /** When the screen does not have it, the percentage tells: under 5% before = over +1,900%. */
  previous?: string;
}

/**
 * "▲ 8%" against the period before, for screens, PDF and Excel alike. Nothing (or under 5% of this
 * period) before → "New", because the percentage would say nothing; never more than ">999%".
 * Null = nothing to say.
 */
export function changeBadge({
  pct,
  current,
  previous,
}: ChangeFigures): { text: string; tone: 'up' | 'down' | 'new' } | null {
  const now = money(current);
  const tooSmall =
    previous !== undefined
      ? money(previous).lessThanOrEqualTo(0) || money(previous).lessThan(now.times('0.05'))
      : pct === null || Number(pct) > 1900;
  if (now.greaterThan(0) && tooSmall) return { text: 'New', tone: 'new' };
  if (pct === null) return null;
  const n = Number(pct);
  const size = Math.abs(n) > 999 ? '>999' : String(Math.abs(n));
  return { text: `${n >= 0 ? '▲' : '▼'} ${size}%`, tone: n >= 0 ? 'up' : 'down' };
}

/** The same as one line: "▲ 8% vs the period before", "New", or "" when there is nothing to say. */
export function changeText(figures: ChangeFigures, than: string): string {
  const badge = changeBadge(figures);
  if (!badge) return '';
  return badge.tone === 'new' ? badge.text : `${badge.text} vs ${than}`;
}

/** Share of a total in whole-and-one-decimal percent ("35.0% margin"); null when the total is 0. */
export function sharePct(part: MoneyInput, total: MoneyInput): Decimal | null {
  const t = money(total);
  if (t.isZero()) return null;
  return money(part).dividedBy(t).times(100).toDecimalPlaces(1, Decimal.ROUND_HALF_UP);
}
