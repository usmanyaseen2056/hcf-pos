import { describe, expect, it } from 'vitest';
import { KEEP_DISCOUNT_CONFIRM, needsKeepDiscountConfirm, piecesAloneTable } from './setLeftOut';

/** The client's lux bedroom example: set $3,000; pieces $1,000 / $1,250 / $2,000 (total $4,250). */
const LUX = [
  { name: 'NIGHTSTAND', price: '1000.00', quantity: 1 },
  { name: 'DRESSER', price: '1250.00', quantity: 1 },
  { name: 'BED', price: '2000.00', quantity: 1 },
];

describe('Set form: each piece bought alone (client 2026-12-28)', () => {
  it('set discount kept: BED alone $1,411.76, customer saves $588.24', () => {
    const rows = piecesAloneTable('3000.00', 'KEEP_SET_DISCOUNT', LUX);
    expect(rows.map((r) => r.text)).toEqual([
      'NIGHTSTAND alone: $705.88 (customer saves $294.12)',
      'DRESSER alone: $882.35 (customer saves $367.65)',
      'BED alone: $1,411.76 (customer saves $588.24)',
    ]);
  });

  it('own price: BED alone $2,000.00, no saving', () => {
    const rows = piecesAloneTable('3000.00', 'INDIVIDUAL_PRICES', LUX);
    expect(rows[2]).toEqual({
      name: 'BED',
      label: 'BED',
      price: '$2,000.00',
      saving: null,
      text: 'BED alone: $2,000.00',
    });
    expect(rows.every((r) => r.saving === null)).toBe(true);
  });

  it('a piece the set has several of shows one unit', () => {
    const rows = piecesAloneTable('387.00', 'KEEP_SET_DISCOUNT', [
      { name: 'CHAIR', price: '79.00', quantity: 4 },
      { name: 'TABLE', price: '549.00', quantity: 1 },
    ]);
    expect(rows[0]!.text).toBe('One CHAIR alone: $35.34 (customer saves $43.66)');
  });

  it('nothing to show for a one-piece set or bad prices', () => {
    expect(piecesAloneTable('100.00', 'KEEP_SET_DISCOUNT', [LUX[0]!])).toEqual([]);
    expect(
      piecesAloneTable('100.00', 'KEEP_SET_DISCOUNT', [
        { name: 'A', price: '0', quantity: 1 },
        { name: 'B', price: '0', quantity: 1 },
      ]),
    ).toEqual([]);
  });
});

describe('Set form: confirm before saving "keep the set discount" (client 2026-12-28)', () => {
  it('asks only when pieces may be left out AND the set discount is kept', () => {
    expect(
      needsKeepDiscountConfirm({ allowPieceRemoval: true, pieceRemovalRule: 'KEEP_SET_DISCOUNT' }),
    ).toBe(true);
    expect(
      needsKeepDiscountConfirm({ allowPieceRemoval: true, pieceRemovalRule: 'INDIVIDUAL_PRICES' }),
    ).toBe(false);
    expect(
      needsKeepDiscountConfirm({ allowPieceRemoval: false, pieceRemovalRule: 'KEEP_SET_DISCOUNT' }),
    ).toBe(false);
  });
  it('says what will happen', () => {
    expect(KEEP_DISCOUNT_CONFIRM).toBe(
      'Customers buying only some pieces will still get the set discount. Are you sure?',
    );
  });
});
