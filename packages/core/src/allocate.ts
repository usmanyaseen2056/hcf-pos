import type { Decimal } from 'decimal.js';
import { check } from './errors.js';
import { Money, money, round2, sum, ZERO, type MoneyInput } from './money.js';

export interface AllocationInput {
  /** The amount to share out (cents). */
  total: MoneyInput;
  /** Each part's weight (e.g. line totals, or piece price × quantity). Not all zero. */
  weights: readonly MoneyInput[];
  /** Index of the part that takes the rounding difference first. */
  remainderIndex: number;
  /**
   * Never give a part more than its own weight (a bill-discount share can never exceed its
   * line). Needs total ≤ Σ weights and weights in whole cents.
   */
  capAtWeights?: boolean;
}

/**
 * Share `total` in proportion to `weights`: each share = round2(total × weight / Σ weights),
 * and the rounding difference goes to the part at `remainderIndex` (calculations.md §2, §6).
 * The shares always add up exactly to `total`.
 *
 * In the rare case where the difference would push that part below 0 or above its weight
 * (e.g. a 2¢ discount over four equal lines), the rest moves cent by cent to the next
 * largest parts, so no share is ever negative or larger than its line.
 */
export function allocateProportionally(input: AllocationInput): Decimal[] {
  const total = money(input.total);
  const weights = input.weights.map((w) => money(w));
  const weightSum = sum(weights);

  check(weights.length > 0, 'Nothing to share between.');
  check(
    weights.every((w) => !w.isNegative()),
    'Weights must not be negative.',
  );
  check(weightSum.greaterThan(0), 'Weights must not all be zero.');
  check(!total.isNegative(), 'The amount to share must not be negative.');
  check(
    input.remainderIndex >= 0 && input.remainderIndex < weights.length,
    'Invalid remainder index.',
  );
  if (input.capAtWeights) {
    check(total.lessThanOrEqualTo(weightSum), 'The amount is larger than the parts can hold.');
    check(
      weights.every((w) => w.decimalPlaces() <= 2),
      'Amounts must be in whole cents.',
    );
  }

  const shares = weights.map((w) => round2(total.times(w).dividedBy(weightSum)));
  let difference = total.minus(sum(shares));
  if (difference.isZero()) return shares;

  // Remainder goes to the chosen part first, then to the others from largest weight down.
  const order = [
    input.remainderIndex,
    ...weights
      .map((w, i) => ({ w, i }))
      .filter(({ i }) => i !== input.remainderIndex)
      .sort((a, b) => b.w.comparedTo(a.w) || a.i - b.i)
      .map(({ i }) => i),
  ];

  for (const i of order) {
    if (difference.isZero()) break;
    const share = shares[i] as Decimal;
    // How far this share may move: down to 0, or up to its own weight when capped.
    const room = difference.greaterThan(0)
      ? input.capAtWeights
        ? (weights[i] as Decimal).minus(share)
        : difference
      : share.negated();
    const step = difference.greaterThan(0)
      ? Money.min(difference, room)
      : Money.max(difference, room);
    shares[i] = share.plus(step);
    difference = difference.minus(step);
  }
  return shares;
}

/** Index of the largest value (first one on a tie). */
export function indexOfLargest(values: readonly MoneyInput[]): number {
  let best = 0;
  let bestValue = ZERO;
  values.forEach((value, i) => {
    const v = money(value);
    if (i === 0 || v.greaterThan(bestValue)) {
      best = i;
      bestValue = v;
    }
  });
  return best;
}
