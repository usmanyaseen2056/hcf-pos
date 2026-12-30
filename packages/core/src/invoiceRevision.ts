/**
 * Edit order revises the invoice in place (client decision 2026-12-30, calculations §25). The
 * invoice keeps its number; lines not delivered yet change; the totals are worked out again from
 * the lines with GST once on the invoice (§3). These are the money rules of one revision.
 */
import { Decimal } from 'decimal.js';
import { CalculationError } from './errors.js';
import { roundToNickel } from './cash.js';
import { lineAmounts, type Discount } from './lines.js';
import { money, round2, sum, type MoneyInput } from './money.js';

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new CalculationError('INVALID_INPUT', message);
}

const share = (amount: MoneyInput, part: number, whole: number) =>
  part === whole ? round2(amount) : round2(money(amount).times(part).dividedBy(whole));

/**
 * A single item sold `quantity` times now sold `newQuantity` times (fewer units taken off, or extra
 * units at the same price — Q4). Its own discount is worked out again for the new quantity (a $
 * discount shared per unit, like §23 Q4); a bill discount share and a §20 price taken off move with
 * the units.
 */
export function revisedItemLine(input: {
  quantity: number;
  newQuantity: number;
  unitPrice: MoneyInput;
  discount: Discount | null;
  /** Stored: the line's own discount + its bill discount share. */
  discountAmount: MoneyInput;
  lineTotal: MoneyInput;
  allocatedAmount: MoneyInput;
}) {
  check(input.quantity > 0 && input.newQuantity > 0, 'Quantities must be more than 0.');
  const before = lineAmounts({
    quantity: input.quantity,
    unitPrice: input.unitPrice,
    discount: input.discount,
  });
  const discount: Discount | null =
    input.discount?.type === 'AMOUNT'
      ? {
          type: 'AMOUNT',
          value: share(input.discount.value, input.newQuantity, input.quantity).toFixed(2),
        }
      : input.discount;
  const after = lineAmounts({ quantity: input.newQuantity, unitPrice: input.unitPrice, discount });
  const billShare = money(input.discountAmount).minus(before.discountAmount);
  const discountAmount = round2(
    after.discountAmount.plus(share(billShare, input.newQuantity, input.quantity)),
  );
  const lineTotal = after.lineGross.minus(discountAmount);
  const takenOff = money(input.lineTotal).minus(input.allocatedAmount);
  return {
    quantity: input.newQuantity,
    discount,
    lineGross: after.lineGross,
    discountAmount,
    lineTotal,
    allocatedAmount: lineTotal.minus(share(takenOff, input.newQuantity, input.quantity)),
  };
}

/**
 * Pieces of a sold set taken off (Q7: a set's pieces can only come off). Each piece gives back its
 * share of what it was worth (§6 allocation, like §22); the set's price drops by the same amount,
 * the number of sets and the discount stay. With more than one set the new unit price is rounded to
 * the cent and the last cent goes to the biggest piece, so the pieces always add up to the line.
 */
export function revisedSetLine(input: {
  quantity: number;
  unitPrice: MoneyInput;
  discountAmount: MoneyInput;
  lineTotal: MoneyInput;
  components: readonly { quantity: number; allocatedAmount: MoneyInput; remove: number }[];
}) {
  check(input.quantity > 0, 'Quantities must be more than 0.');
  check(
    input.components.every((c) => c.remove >= 0 && c.remove <= c.quantity),
    'Only units still on the set can come off.',
  );
  const pieces = input.components.map((c) => {
    const off = share(c.allocatedAmount, c.remove, c.quantity);
    return {
      quantity: c.quantity - c.remove,
      allocatedAmount: round2(money(c.allocatedAmount).minus(off)),
      off,
    };
  });
  const removedAll = pieces.every((p) => p.quantity === 0);
  const wanted = round2(money(input.lineTotal).minus(sum(pieces.map((p) => p.off))));
  const discountAmount = round2(input.discountAmount);
  const unitPrice = removedAll
    ? round2(input.unitPrice)
    : round2(wanted.plus(discountAmount).dividedBy(input.quantity));
  const lineGross = round2(unitPrice.times(input.quantity));
  const lineTotal = removedAll ? round2('0') : lineGross.minus(discountAmount);
  const left = pieces.filter((p) => p.quantity > 0);
  const diff = lineTotal.minus(wanted);
  if (!diff.isZero() && left.length) {
    const biggest = left.reduce((a, b) =>
      b.allocatedAmount.greaterThan(a.allocatedAmount) ? b : a,
    );
    biggest.allocatedAmount = biggest.allocatedAmount.plus(diff);
  }
  return {
    removedAll,
    unitPrice,
    lineGross,
    discountAmount,
    lineTotal,
    components: pieces.map((p) => ({
      quantity: p.quantity,
      allocatedAmount: p.quantity === 0 ? round2('0') : p.allocatedAmount,
      removed: p.quantity === 0,
    })),
  };
}

/**
 * What the revision means for the money (§25): the new total against what is paid and credited.
 * More than before → the customer pays the difference (as far as it is not paid yet); less than what
 * is paid → the difference goes back (§22 order, `partialCancelRefund`).
 */
export function revisionMoney(input: {
  newTotal: MoneyInput;
  amountPaid: MoneyInput;
  amountCredited: MoneyInput;
}) {
  const owing = round2(money(input.newTotal).minus(input.amountPaid).minus(input.amountCredited));
  return owing.isNegative()
    ? { toPay: round2('0'), back: owing.negated() }
    : { toPay: owing, back: round2('0') };
}

export type RevisionMethod = 'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT' | 'FINANCE';

/** The order store credit given back is taken off the payments (§22's order, Finance after credit). */
const STORE_CREDIT_FROM: readonly RevisionMethod[] = [
  'STORE_CREDIT',
  'FINANCE',
  'ETRANSFER',
  'CARD',
  'CASH',
];

/**
 * Money back on a revision lowers the payments on the invoice (owner Q2): each refund comes off the
 * payments of its own method, store credit off store credit / Finance first, then the others —
 * newest payment first. Returns how much each payment goes down (only those that change).
 */
export function revisionUnallocate(input: {
  /** Confirmed payments on the invoice: what each still pays on it. */
  allocations: readonly {
    key: string;
    method: RevisionMethod;
    number: number;
    amount: MoneyInput;
  }[];
  /** Refund rows: the amount taken off the invoice for each (before cash rounding). */
  refunds: readonly { method: RevisionMethod; paid: MoneyInput }[];
  storeCredit: MoneyInput;
}): { key: string; amount: Decimal }[] {
  const left = new Map(input.allocations.map((a) => [a.key, round2(a.amount)]));
  const lowered = new Map<string, Decimal>();
  const newestFirst = [...input.allocations].sort((a, b) => b.number - a.number);
  const take = (methods: readonly RevisionMethod[], amount: MoneyInput) => {
    let rest = round2(amount);
    for (const method of methods)
      for (const a of newestFirst.filter((x) => x.method === method)) {
        if (!rest.greaterThan(0)) return;
        const n = Decimal.min(rest, left.get(a.key)!);
        if (!n.greaterThan(0)) continue;
        left.set(a.key, left.get(a.key)!.minus(n));
        lowered.set(a.key, (lowered.get(a.key) ?? round2('0')).plus(n));
        rest = rest.minus(n);
      }
    check(!rest.greaterThan(0), 'More money back than was paid on the invoice.');
  };
  for (const r of input.refunds) take([r.method], r.paid);
  take(STORE_CREDIT_FROM, input.storeCredit);
  return input.allocations
    .filter((a) => lowered.has(a.key))
    .map((a) => ({ key: a.key, amount: lowered.get(a.key)! }));
}

/** The ways money can go back on a revision (client 2026-12-30, "Give refund"). */
export type RevisionRefundMethod = 'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT';

/**
 * "Give refund" after an Edit order (client 2026-12-30, calculations §25): the person chooses how the
 * money back goes — one method or a split. `suggested` is the §22 split (the way the customer paid).
 * Each row's amount is what comes off the invoice; cash is handed out rounded to 5¢ (card and
 * e-Transfer never rounded). Rows must add up to exactly the money back. Choosing more by a method
 * than the §22 split gives it (another method than the one paid, or store credit) needs the Owner.
 * A Finance sale: store credit only.
 */
export function chosenRevisionRefund(input: {
  back: MoneyInput;
  rows: readonly { method: RevisionRefundMethod; amount: MoneyInput }[];
  suggested: { refunds: readonly { method: string; paid: MoneyInput }[]; storeCredit: MoneyInput };
  finance: boolean;
}) {
  const back = round2(input.back);
  check(input.rows.length > 0, 'Choose how the money goes back.');
  check(
    new Set(input.rows.map((r) => r.method)).size === input.rows.length,
    'Each method only once.',
  );
  check(
    input.rows.every((r) => round2(r.amount).greaterThan(0)),
    'Each amount must be more than 0.',
  );
  check(
    round2(sum(input.rows.map((r) => r.amount))).equals(back),
    `The amounts must add up to ${back.toFixed(2)}.`,
  );
  check(
    !input.finance || input.rows.every((r) => r.method === 'STORE_CREDIT'),
    'Finance sale — money back is store credit only.',
  );
  const suggestedOf = (method: RevisionRefundMethod) =>
    method === 'STORE_CREDIT'
      ? round2(input.suggested.storeCredit)
      : round2(sum(input.suggested.refunds.filter((r) => r.method === method).map((r) => r.paid)));
  const refunds = input.rows
    .filter((r) => r.method !== 'STORE_CREDIT')
    .map((r) => {
      const paid = round2(r.amount);
      const refund = r.method === 'CASH' ? roundToNickel(paid) : paid;
      check(refund.greaterThan(0), 'Cash under 3¢ rounds to nothing: give it as store credit.');
      return {
        method: r.method as Exclude<RevisionRefundMethod, 'STORE_CREDIT'>,
        paid,
        cashRounding: refund.minus(paid),
        refund,
      };
    });
  const store = input.rows.find((r) => r.method === 'STORE_CREDIT');
  return {
    refunds,
    storeCredit: store ? round2(store.amount) : round2('0'),
    ownerNeeded: input.rows.some((r) => round2(r.amount).greaterThan(suggestedOf(r.method))),
  };
}
