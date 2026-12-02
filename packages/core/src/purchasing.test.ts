/** Edge cases of the purchasing rules (the numbered vectors are in vectors.test.ts §16). */
import { describe, expect, it } from 'vitest';
import { CalculationError } from './errors.js';
import {
  billOpen,
  billState,
  checkReceive,
  documentTotal,
  fillOldestFirst,
  purchaseTotals,
} from './purchasing.js';

const refused = (fn: () => unknown, code = 'INVALID_INPUT') => {
  expect(fn).toThrow(CalculationError);
  try {
    fn();
  } catch (e) {
    expect((e as CalculationError).code).toBe(code);
  }
};

describe('purchasing rules', () => {
  it('adds several lines and rounds GST once for the document', () => {
    const t = purchaseTotals(
      [
        { quantity: 3, unitCost: '82.33' },
        { quantity: 1, unitCost: '0.10' },
      ],
      '5',
    );
    // 246.99 + 0.10 = 247.09; GST 12.3545 → 12.35
    expect([t.subtotal.toFixed(2), t.gst.toFixed(2), t.total.toFixed(2)]).toEqual([
      '247.09',
      '12.35',
      '259.44',
    ]);
    expect(purchaseTotals([], '5').total.toFixed(2)).toBe('0.00');
  });

  it('refuses negative costs, rates and broken quantities', () => {
    refused(() => purchaseTotals([{ quantity: 1, unitCost: '-1' }], '5'));
    refused(() => purchaseTotals([{ quantity: 1.5, unitCost: '1' }], '5'));
    refused(() => purchaseTotals([], '-5'));
  });

  it('checks a bill typed from paper', () => {
    expect(documentTotal('100.00', '0').toFixed(2)).toBe('100.00');
    refused(() => documentTotal('0', '0'));
    refused(() => documentTotal('100.00', '-1'));
    refused(() => documentTotal('100.00', '100.01'));
  });

  it('never pays or credits a bill beyond its total', () => {
    expect(billState('100.00', '0', '0')).toBe('OPEN');
    expect(billState('100.00', '0', '100.00')).toBe('PAID');
    refused(() => billOpen('100.00', '60.00', '40.01'));
  });

  it('fills oldest first and keeps what does not fit', () => {
    const r = fillOldestFirst('50.00', ['0', '30.00', '40.00']);
    expect(r.parts.map((p) => p.toFixed(2))).toEqual(['0.00', '30.00', '20.00']);
    expect(r.left.toFixed(2)).toBe('0.00');
    expect(fillOldestFirst('10.00', []).left.toFixed(2)).toBe('10.00');
    refused(() => fillOldestFirst('0', ['10.00']));
    refused(() => fillOldestFirst('5.00', ['-1']));
  });

  it('receives part of a line and refuses nothing-ordered lines', () => {
    expect(checkReceive({ ordered: 6, receivedBefore: 2, good: 1, damaged: 0 })).toEqual({
      stillToCome: 3,
    });
    refused(() => checkReceive({ ordered: 0, receivedBefore: 0, good: 0, damaged: 0 }));
    refused(() => checkReceive({ ordered: 2, receivedBefore: 0, good: -1, damaged: 0 }));
  });
});
