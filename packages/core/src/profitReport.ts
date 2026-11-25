import type { Decimal } from 'decimal.js';
import { check, checkQuantity } from './errors.js';
import { money, round2, sum, type MoneyInput } from './money.js';

export interface SoldItem {
  /** Average cost per unit saved at the time of sale (4 decimals). */
  unitCost: MoneyInput;
  quantity: number;
}

export interface ProfitReportInput {
  /** Invoices in the period: subtotal (products + delivery, after discounts, before GST) and items sold. */
  invoices: readonly { subtotal: MoneyInput; items: readonly SoldItem[] }[];
  /** Credit notes in the period: subtotal (before GST) and items returned. */
  creditNotes: readonly { subtotal: MoneyInput; items: readonly SoldItem[] }[];
  /** Expenses in the period; voided ones are ignored. */
  expenses: readonly { amountTotal: MoneyInput; gstAmount: MoneyInput; voided: boolean }[];
}

export interface ProfitReport {
  salesBeforeGst: Decimal;
  costOfGoodsSold: Decimal;
  grossProfit: Decimal;
  expensesNet: Decimal;
  netProfit: Decimal;
}

/**
 * calculations.md §14:
 *   grossProfit = Σ sales before GST − Σ (unitCost × qty sold)   (credit notes reduce both)
 *   netProfit   = grossProfit − Σ non-void expenses (amountTotal − gstAmount)
 * GST is never profit. Totals are rounded to cents at the end.
 */
export function profitReport(input: ProfitReportInput): ProfitReport {
  const costOf = (items: readonly SoldItem[]) =>
    sum(
      items.map((item) => {
        checkQuantity(item.quantity, 'Quantity');
        check(!money(item.unitCost).isNegative(), 'Costs must not be negative.');
        return money(item.unitCost).times(item.quantity);
      }),
    );

  const salesBeforeGst = round2(
    sum(input.invoices.map((i) => i.subtotal)).minus(sum(input.creditNotes.map((c) => c.subtotal))),
  );
  const costOfGoodsSold = round2(
    sum(input.invoices.map((i) => costOf(i.items))).minus(
      sum(input.creditNotes.map((c) => costOf(c.items))),
    ),
  );
  const expensesNet = round2(
    sum(
      input.expenses.filter((e) => !e.voided).map((e) => money(e.amountTotal).minus(e.gstAmount)),
    ),
  );
  const grossProfit = salesBeforeGst.minus(costOfGoodsSold);
  return {
    salesBeforeGst,
    costOfGoodsSold,
    grossProfit,
    expensesNet,
    netProfit: grossProfit.minus(expensesNet),
  };
}
