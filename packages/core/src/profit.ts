import type { Decimal } from 'decimal.js';
import { check, checkQuantity } from './errors.js';
import { ceilCents, money, round2, sum, type MoneyInput } from './money.js';

/** Same names as the BelowFloorAction enum in the database. */
export type BelowFloorAction = 'BLOCK' | 'REQUIRE_PIN';

/** calculations.md §9: margin% = (price − cost) / price × 100, rounded to 2 decimals. */
export function marginPct(price: MoneyInput, cost: MoneyInput): Decimal {
  const p = money(price);
  check(p.greaterThan(0), 'The price must be more than zero to work out a margin.');
  return round2(p.minus(cost).dividedBy(p).times(100));
}

/** calculations.md §9: lowestAllowedPrice = ceil_to_cent(cost / (1 − minProfitPct / 100)). */
export function lowestAllowedPrice(cost: MoneyInput, minProfitPct: MoneyInput): Decimal {
  const min = money(minProfitPct);
  check(!min.isNegative() && min.lessThan(100), 'The minimum profit must be between 0% and 100%.');
  check(!money(cost).isNegative(), 'The cost must not be negative.');
  return ceilCents(money(cost).dividedBy(money('1').minus(min.dividedBy(100))));
}

/** calculations.md §9: set cost = Σ piece average cost × quantity taken. */
export function setCost(pieces: readonly { avgCost: MoneyInput; quantity: number }[]): Decimal {
  for (const piece of pieces) checkQuantity(piece.quantity, 'Piece quantity');
  return sum(pieces.map((p) => money(p.avgCost).times(p.quantity)));
}

export interface PriceCheckInput {
  /** The line before any discount (quantity × price). */
  lineGross: MoneyInput;
  /** All discount on the line: its own plus its share of the bill discount. */
  totalDiscount: MoneyInput;
  /** Cost of everything on the line (average cost × quantity; sets: setCost). */
  cost: MoneyInput;
  /** Business setting minProfitPct (default 15). */
  minProfitPct: MoneyInput;
  /** Business setting belowFloorAction. */
  belowFloorAction: BelowFloorAction;
  /** The signed-in person's User.discountLimitPct. */
  discountLimitPct: MoneyInput;
}

export type PriceCheckReason = 'BELOW_PROFIT_FLOOR' | 'OVER_DISCOUNT_LIMIT';

export interface PriceCheckResult {
  result: 'ok' | 'needsPin' | 'blocked';
  reasons: PriceCheckReason[];
  /** Line price after all discounts. */
  netPrice: Decimal;
  /** Margin on the net price (null when the net price is 0). */
  marginPct: Decimal | null;
  lowestAllowedPrice: Decimal;
  /** Total discount as a % of the line gross (exact, not rounded). */
  discountPct: Decimal;
}

/**
 * calculations.md §9 — may this line be sold at this price?
 * Both checks use the same net price (gross − own discount − bill-discount share):
 *  - below the lowest allowed price → BLOCK or REQUIRE_PIN (business setting);
 *  - total discount % above the person's own limit → needs a manager/owner PIN.
 */
export function checkLinePrice(input: PriceCheckInput): PriceCheckResult {
  const gross = money(input.lineGross);
  const discount = money(input.totalDiscount);
  check(gross.greaterThan(0), 'The line must have a price.');
  check(
    !discount.isNegative() && discount.lessThanOrEqualTo(gross),
    'The discount must be between 0 and the line price.',
  );

  const netPrice = gross.minus(discount);
  const lowest = lowestAllowedPrice(input.cost, input.minProfitPct);
  const discountPct = discount.dividedBy(gross).times(100);

  const reasons: PriceCheckReason[] = [];
  if (netPrice.lessThan(lowest)) reasons.push('BELOW_PROFIT_FLOOR');
  if (discountPct.greaterThan(input.discountLimitPct)) reasons.push('OVER_DISCOUNT_LIMIT');

  let result: PriceCheckResult['result'] = 'ok';
  if (reasons.length > 0) result = 'needsPin';
  if (reasons.includes('BELOW_PROFIT_FLOOR') && input.belowFloorAction === 'BLOCK')
    result = 'blocked';

  return {
    result,
    reasons,
    netPrice,
    marginPct: netPrice.isZero() ? null : marginPct(netPrice, input.cost),
    lowestAllowedPrice: lowest,
    discountPct,
  };
}
