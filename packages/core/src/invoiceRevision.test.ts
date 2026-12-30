import { describe, expect, it } from 'vitest';
import {
  chosenRevisionRefund,
  type RevisionRefundMethod,
  revisedItemLine,
  revisedSetLine,
  revisionMoney,
  revisionUnallocate,
} from './invoiceRevision.js';
import { documentTotals } from './totals.js';

/** Invoice 3.1 after a revision: its lines' gross and discounts, delivery 79.00, GST 5% once. */
const totals = (lines: [string, string][]) => {
  const t = documentTotals({
    lines: lines.map(([lineGross, discountAmount]) => ({ lineGross, discountAmount })),
    deliveryCharge: '79.00',
    taxRatePct: '5',
  });
  return [t.subtotal.toFixed(2), t.taxTotal.toFixed(2), t.total.toFixed(2)];
};
const MILANO: [string, string] = ['1299.00', '0.00'];
const OSLO: [string, string] = ['349.00', '34.90'];
const paidInFull = { amountPaid: '1776.71', amountCredited: '0' };
const money = (r: ReturnType<typeof revisionMoney>) => [r.toPay.toFixed(2), r.back.toFixed(2)];

describe('§25 the revised invoice (invoice 3.1: 1,692.10 + GST 84.61 = 1,776.71)', () => {
  it('3.1 itself adds up again from its lines', () => {
    expect(totals([MILANO, OSLO])).toEqual(['1692.10', '84.61', '1776.71']);
  });
  it('25.1 Walnut → Oak 379.00: 1,757.00 + 87.85 = 1,844.85; 68.14 to pay', () => {
    const t = totals([MILANO, ['379.00', '0.00']]);
    expect(t).toEqual(['1757.00', '87.85', '1844.85']);
    expect(money(revisionMoney({ newTotal: t[2]!, ...paidInFull }))).toEqual(['68.14', '0.00']);
  });
  it('25.2 Oslo off, 200.00 service on: 1,656.90; 119.81 back', () => {
    const t = documentTotals({
      lines: [{ lineGross: '1299.00', discountAmount: '0' }],
      services: [{ amount: '200.00', taxable: true }],
      deliveryCharge: '79.00',
      taxRatePct: '5',
    });
    expect(t.total.toFixed(2)).toBe('1656.90');
    expect(money(revisionMoney({ newTotal: t.total, ...paidInFull }))).toEqual(['0.00', '119.81']);
  });
  it('25.3 card deposit 500.00: 1,344.85 to pay', () => {
    expect(
      money(revisionMoney({ newTotal: '1844.85', amountPaid: '500.00', amountCredited: '0' })),
    ).toEqual(['1344.85', '0.00']);
  });
  it('25.8 one extra Oslo at the same price and 10%: 2,006.20 + 100.31 = 2,106.51; 329.80', () => {
    const oslo = revisedItemLine({
      quantity: 1,
      newQuantity: 2,
      unitPrice: '349.00',
      discount: { type: 'PERCENT', value: '10' },
      discountAmount: '34.90',
      lineTotal: '314.10',
      allocatedAmount: '314.10',
    });
    expect([oslo.lineGross, oslo.discountAmount, oslo.lineTotal].map((d) => d.toFixed(2))).toEqual([
      '698.00',
      '69.80',
      '628.20',
    ]);
    const t = totals([MILANO, [oslo.lineGross.toFixed(2), oslo.discountAmount.toFixed(2)]]);
    expect(t).toEqual(['2006.20', '100.31', '2106.51']);
    expect(money(revisionMoney({ newTotal: t[2]!, ...paidInFull }))).toEqual(['329.80', '0.00']);
  });
  it('25.9 Oslo 50.00 off instead of 10%: 1,760.85; 15.86 back', () => {
    const t = totals([MILANO, ['349.00', '50.00']]);
    expect(t[2]).toBe('1760.85');
    expect(money(revisionMoney({ newTotal: t[2]!, ...paidInFull }))).toEqual(['0.00', '15.86']);
  });
  it('25.11 two revisions (25.1, then the Oak off): 1,446.90; 397.95 back if the 68.14 was paid, else 329.81', () => {
    const t = totals([MILANO]);
    expect(t[2]).toBe('1446.90');
    expect(
      money(revisionMoney({ newTotal: t[2]!, amountPaid: '1844.85', amountCredited: '0' })),
    ).toEqual(['0.00', '397.95']);
    expect(money(revisionMoney({ newTotal: t[2]!, ...paidInFull }))).toEqual(['0.00', '329.81']);
  });
});

describe('§25 a single item: fewer or more units', () => {
  it('a $ discount, a bill discount share and a price taken off move with the units', () => {
    const r = revisedItemLine({
      quantity: 2,
      newQuantity: 1,
      unitPrice: '100.00',
      discount: { type: 'AMOUNT', value: '20.00' },
      discountAmount: '30.00',
      lineTotal: '170.00',
      allocatedAmount: '160.00',
    });
    expect(r.discount).toEqual({ type: 'AMOUNT', value: '10.00' });
    expect([r.discountAmount, r.lineTotal, r.allocatedAmount].map((d) => d.toFixed(2))).toEqual([
      '15.00',
      '85.00',
      '80.00',
    ]);
  });
  it('no discount', () => {
    const r = revisedItemLine({
      quantity: 1,
      newQuantity: 3,
      unitPrice: '10.00',
      discount: null,
      discountAmount: '0',
      lineTotal: '10.00',
      allocatedAmount: '10.00',
    });
    expect(r.lineTotal.toFixed(2)).toBe('30.00');
    expect(r.discount).toBeNull();
  });
  it('refuses 0 units', () => {
    expect(() =>
      revisedItemLine({
        quantity: 1,
        newQuantity: 0,
        unitPrice: '10.00',
        discount: null,
        discountAmount: '0',
        lineTotal: '10.00',
        allocatedAmount: '10.00',
      }),
    ).toThrow(/more than 0/);
  });
});

describe('§25 pieces off a set', () => {
  it('one set: the price drops by the piece’s share', () => {
    const r = revisedSetLine({
      quantity: 1,
      unitPrice: '1000.00',
      discountAmount: '0',
      lineTotal: '1000.00',
      components: [
        { quantity: 1, allocatedAmount: '600.00', remove: 0 },
        { quantity: 4, allocatedAmount: '400.00', remove: 1 },
      ],
    });
    expect(r.removedAll).toBe(false);
    expect([r.unitPrice, r.lineTotal].map((d) => d.toFixed(2))).toEqual(['900.00', '900.00']);
    expect(r.components.map((c) => [c.quantity, c.allocatedAmount.toFixed(2)])).toEqual([
      [1, '600.00'],
      [3, '300.00'],
    ]);
  });
  it('two sets: the unit price is rounded, the cent goes to the biggest piece; a piece all gone', () => {
    const r = revisedSetLine({
      quantity: 2,
      unitPrice: '499.99',
      discountAmount: '0',
      lineTotal: '999.98',
      components: [
        { quantity: 2, allocatedAmount: '333.33', remove: 0 },
        { quantity: 2, allocatedAmount: '666.65', remove: 1 },
        { quantity: 2, allocatedAmount: '0.00', remove: 2 },
      ],
    });
    expect([r.unitPrice, r.lineTotal].map((d) => d.toFixed(2))).toEqual(['333.33', '666.66']);
    expect(r.components.map((c) => [c.quantity, c.allocatedAmount.toFixed(2), c.removed])).toEqual([
      [2, '333.34', false],
      [1, '333.32', false],
      [0, '0.00', true],
    ]);
  });
  it('every piece off: the line goes', () => {
    const r = revisedSetLine({
      quantity: 1,
      unitPrice: '125.12',
      discountAmount: '0',
      lineTotal: '125.12',
      components: [{ quantity: 1, allocatedAmount: '125.12', remove: 1 }],
    });
    expect(r.removedAll).toBe(true);
    expect(r.lineTotal.toFixed(2)).toBe('0.00');
  });
  it('the cent goes to the biggest piece wherever it is; all off with a price taken off', () => {
    const r = revisedSetLine({
      quantity: 2,
      unitPrice: '499.99',
      discountAmount: '0',
      lineTotal: '999.98',
      components: [
        { quantity: 2, allocatedAmount: '666.65', remove: 1 },
        { quantity: 2, allocatedAmount: '333.33', remove: 0 },
      ],
    });
    expect(r.components.map((c) => c.allocatedAmount.toFixed(2))).toEqual(['333.32', '333.34']);
    const all = revisedSetLine({
      quantity: 1,
      unitPrice: '110.00',
      discountAmount: '0',
      lineTotal: '110.00',
      components: [{ quantity: 1, allocatedAmount: '100.00', remove: 1 }],
    });
    expect([all.removedAll, all.lineTotal.toFixed(2)]).toEqual([true, '0.00']);
  });
  it('refuses more than is on the set', () => {
    expect(() =>
      revisedSetLine({
        quantity: 1,
        unitPrice: '1.00',
        discountAmount: '0',
        lineTotal: '1.00',
        components: [{ quantity: 1, allocatedAmount: '1.00', remove: 2 }],
      }),
    ).toThrow(/still on the set/);
    expect(() =>
      revisedSetLine({
        quantity: 0,
        unitPrice: '1.00',
        discountAmount: '0',
        lineTotal: '1.00',
        components: [],
      }),
    ).toThrow(/more than 0/);
  });
});

describe('§25 money back lowers the payments on the invoice (Q2)', () => {
  it('a card refund comes off the newest card payment first', () => {
    const r = revisionUnallocate({
      allocations: [
        { key: 'a', method: 'CARD', number: 1, amount: '100.00' },
        { key: 'b', method: 'CARD', number: 2, amount: '50.00' },
        { key: 'c', method: 'CASH', number: 3, amount: '40.00' },
      ],
      refunds: [{ method: 'CARD', paid: '119.81' }],
      storeCredit: '0',
    });
    expect(r.map((x) => [x.key, x.amount.toFixed(2)])).toEqual([
      ['a', '69.81'],
      ['b', '50.00'],
    ]);
  });
  it('store credit comes off store credit, then Finance, then the others', () => {
    const r = revisionUnallocate({
      allocations: [
        { key: 'f', method: 'FINANCE', number: 1, amount: '1726.71' },
        { key: 's', method: 'STORE_CREDIT', number: 2, amount: '50.00' },
      ],
      refunds: [],
      storeCredit: '119.81',
    });
    expect(r.map((x) => [x.key, x.amount.toFixed(2)])).toEqual([
      ['f', '69.81'],
      ['s', '50.00'],
    ]);
  });
  it('a payment with nothing left on the invoice is skipped', () => {
    const r = revisionUnallocate({
      allocations: [
        { key: 'a', method: 'CARD', number: 1, amount: '30.00' },
        { key: 'b', method: 'CARD', number: 2, amount: '0.00' },
      ],
      refunds: [{ method: 'CARD', paid: '10.00' }],
      storeCredit: '0',
    });
    expect(r.map((x) => [x.key, x.amount.toFixed(2)])).toEqual([['a', '10.00']]);
  });
  it('refuses more than was paid', () => {
    expect(() =>
      revisionUnallocate({
        allocations: [{ key: 'a', method: 'CARD', number: 1, amount: '10.00' }],
        refunds: [{ method: 'CARD', paid: '10.01' }],
        storeCredit: '0',
      }),
    ).toThrow(/than was paid/);
  });
});

describe('§25 Give refund: how the money back goes (client 2026-12-30)', () => {
  // 25.2: card 119.81 back.
  const card = { refunds: [{ method: 'CARD', paid: '119.81' }], storeCredit: '0.00' };
  it('the way it was paid: no Owner needed', () => {
    const r = chosenRevisionRefund({
      back: '119.81',
      rows: [{ method: 'CARD', amount: '119.81' }],
      suggested: card,
      finance: false,
    });
    expect(r.ownerNeeded).toBe(false);
    expect(r.refunds.map((x) => [x.method, x.refund.toFixed(2)])).toEqual([['CARD', '119.81']]);
    expect(r.storeCredit.toFixed(2)).toBe('0.00');
  });
  it('cash instead of card: rounded to 5¢ (119.80, −0.01), Owner needed', () => {
    const r = chosenRevisionRefund({
      back: '119.81',
      rows: [{ method: 'CASH', amount: '119.81' }],
      suggested: card,
      finance: false,
    });
    expect(r.ownerNeeded).toBe(true);
    expect(r.refunds[0]!.refund.toFixed(2)).toBe('119.80');
    expect(r.refunds[0]!.cashRounding.toFixed(2)).toBe('-0.01');
  });
  it('store credit, or a split with store credit: Owner needed', () => {
    const all = chosenRevisionRefund({
      back: '119.81',
      rows: [{ method: 'STORE_CREDIT', amount: '119.81' }],
      suggested: card,
      finance: false,
    });
    expect(all.ownerNeeded).toBe(true);
    expect(all.storeCredit.toFixed(2)).toBe('119.81');
    const split = chosenRevisionRefund({
      back: '119.81',
      rows: [
        { method: 'CARD', amount: '100.00' },
        { method: 'STORE_CREDIT', amount: '19.81' },
      ],
      suggested: card,
      finance: false,
    });
    expect(split.ownerNeeded).toBe(true);
  });
  it('split the way it was paid (e-Transfer 50.00 + card 69.81): no Owner', () => {
    const r = chosenRevisionRefund({
      back: '119.81',
      rows: [
        { method: 'ETRANSFER', amount: '50.00' },
        { method: 'CARD', amount: '69.81' },
      ],
      suggested: {
        refunds: [
          { method: 'ETRANSFER', paid: '50.00' },
          { method: 'CARD', paid: '69.81' },
        ],
        storeCredit: '0',
      },
      finance: false,
    });
    expect(r.ownerNeeded).toBe(false);
  });
  it('refused: wrong total, a method twice, 0.00, nothing, Finance not store credit, 2¢ cash', () => {
    const go = (rows: { method: RevisionRefundMethod; amount: string }[], finance = false) =>
      chosenRevisionRefund({ back: '119.81', rows, suggested: card, finance });
    expect(() => go([{ method: 'CARD', amount: '100.00' }])).toThrow(/add up to 119.81/);
    expect(() =>
      go([
        { method: 'CARD', amount: '100.00' },
        { method: 'CARD', amount: '19.81' },
      ]),
    ).toThrow(/only once/);
    expect(() =>
      go([
        { method: 'CARD', amount: '119.81' },
        { method: 'CASH', amount: '0.00' },
      ]),
    ).toThrow(/more than 0/);
    expect(() => go([])).toThrow(/Choose how/);
    expect(() => go([{ method: 'CARD', amount: '119.81' }], true)).toThrow(/store credit only/);
    expect(go([{ method: 'STORE_CREDIT', amount: '119.81' }], true).storeCredit.toFixed(2)).toBe(
      '119.81',
    );
    expect(() =>
      chosenRevisionRefund({
        back: '0.02',
        rows: [{ method: 'CASH', amount: '0.02' }],
        suggested: card,
        finance: false,
      }),
    ).toThrow(/rounds to nothing/);
  });
});
