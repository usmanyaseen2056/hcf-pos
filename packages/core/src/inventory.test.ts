/** Phase 04 rules: stock changes never go negative, set figures, SKU code suggestions. */
import { describe, expect, it } from 'vitest';
import { CalculationError } from './errors.js';
import { setSummary } from './sets.js';
import { abbreviate, normalizeSkuCode, SKU_CODE_PATTERN, suggestSkuCode } from './sku.js';
import { checkCoversReservations, stockAfterChange } from './stock.js';

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CalculationError);
    return (error as CalculationError).code;
  }
  throw new Error('expected an error');
}

describe('stock changes (CLAUDE.md rule 8)', () => {
  it('adds and removes sellable and damaged stock', () => {
    expect(stockAfterChange({ onHand: 4, damaged: 0 }, { sellable: -1, damaged: 1 })).toEqual({
      onHand: 3,
      damaged: 1,
    });
    expect(stockAfterChange({ onHand: 0, damaged: 2 }, { sellable: 2, damaged: -2 })).toEqual({
      onHand: 2,
      damaged: 0,
    });
  });

  it('refuses to make sellable stock negative', () => {
    expect(
      codeOf(() => stockAfterChange({ onHand: 2, damaged: 0 }, { sellable: -3, damaged: 0 })),
    ).toBe('STOCK_NEGATIVE');
  });

  it('refuses to make damaged stock negative', () => {
    expect(
      codeOf(() => stockAfterChange({ onHand: 5, damaged: 1 }, { sellable: 2, damaged: -2 })),
    ).toBe('STOCK_NEGATIVE');
  });

  it('refuses part units and broken current stock', () => {
    expect(
      codeOf(() => stockAfterChange({ onHand: 2, damaged: 0 }, { sellable: 0.5, damaged: 0 })),
    ).toBe('INVALID_INPUT');
    expect(
      codeOf(() => stockAfterChange({ onHand: -1, damaged: 0 }, { sellable: 1, damaged: 0 })),
    ).toBe('INVALID_INPUT');
  });

  it('keeps reserved stock: on hand after the change must cover reservations', () => {
    expect(() => checkCoversReservations(4, 4)).not.toThrow();
    expect(codeOf(() => checkCoversReservations(3, 4))).toBe('STOCK_RESERVED');
  });
});

describe('set summary (AddProductSet mock-up)', () => {
  const modern = [
    { individualPrice: '1699.99', cost: '900.00', quantity: 1 },
    { individualPrice: '1299.99', cost: '650.00', quantity: 1 },
    { individualPrice: '799.99', cost: '350.00', quantity: 1 },
  ];

  it('Modern Sofa Set: cost 1,900.00, profit 1,699.99 (47.22%), customer saves 199.98 (5.26%)', () => {
    const s = setSummary({ setPrice: '3599.99', pieces: modern });
    expect(s.cost.toFixed(2)).toBe('1900.00');
    expect(s.individualTotal.toFixed(2)).toBe('3799.97');
    expect(s.profit.toFixed(2)).toBe('1699.99');
    expect(s.profitPct?.toFixed(2)).toBe('47.22');
    expect(s.savings.toFixed(2)).toBe('199.98');
    expect(s.savingsPct?.toFixed(2)).toBe('5.26');
  });

  it('Ria "table + 4 chairs": cost 810.00 (560 + 4 × 62.50)', () => {
    const s = setSummary({
      setPrice: '1299.00',
      pieces: [
        { individualPrice: '799.00', cost: '560.00', quantity: 1 },
        { individualPrice: '149.00', cost: '62.50', quantity: 4 },
      ],
    });
    expect(s.cost.toFixed(2)).toBe('810.00');
    expect(s.individualTotal.toFixed(2)).toBe('1395.00');
    expect(s.savings.toFixed(2)).toBe('96.00');
  });

  it('no percentages when the prices are zero', () => {
    const s = setSummary({
      setPrice: '0',
      pieces: [{ individualPrice: '0', cost: '0', quantity: 1 }],
    });
    expect(s.profitPct).toBeNull();
    expect(s.savingsPct).toBeNull();
  });

  it('refuses a negative price, no pieces or a zero quantity', () => {
    expect(codeOf(() => setSummary({ setPrice: '-1', pieces: modern }))).toBe('INVALID_INPUT');
    expect(codeOf(() => setSummary({ setPrice: '1', pieces: [] }))).toBe('INVALID_INPUT');
    expect(
      codeOf(() =>
        setSummary({ setPrice: '1', pieces: [{ individualPrice: '1', cost: '1', quantity: 0 }] }),
      ),
    ).toBe('INVALID_INPUT');
  });
});

describe('SKU codes', () => {
  it.each([
    ['Grey', 'GRY'],
    ['Chair', 'CHR'],
    ['Sofa', 'SOF'],
    ['Ria', 'RIA'],
    ['Oslo', 'OSL'],
    ['White marble / Gold', 'WHT'],
    ['3-Seater', '3ST'],
    ['Crème', 'CRM'],
    ['Aaaa', 'AAA'],
    ['Ox', 'OX'],
  ])('%s → %s', (name, code) => {
    expect(abbreviate(name)).toBe(code);
  });

  it('builds PRODUCT-PIECE-COLOUR, or PRODUCT-COLOUR for single items', () => {
    expect(
      suggestSkuCode({ product: 'Modern Sofa Set', piece: 'Sofa', variant: 'Grey' }, new Set()),
    ).toBe('MDR-SOF-GRY');
    expect(suggestSkuCode({ product: 'Oslo Coffee Table', variant: 'Walnut' }, new Set())).toBe(
      'OSL-WLN',
    );
    expect(suggestSkuCode({ product: 'Oslo', piece: ' ', variant: '//' }, new Set())).toBe('OSL');
  });

  it('adds -2, -3 … when the code is already used', () => {
    const taken = new Set(['OSL-WLN', 'OSL-WLN-2']);
    expect(suggestSkuCode({ product: 'Oslo', variant: 'Walnut' }, taken)).toBe('OSL-WLN-3');
  });

  it('falls back to SKU when the names have no letters', () => {
    expect(suggestSkuCode({ product: '***', variant: '' }, new Set(['SKU']))).toBe('SKU-2');
  });

  it('normalises typed codes and checks the pattern', () => {
    expect(normalizeSkuCode(' mod sof gry ')).toBe('MOD-SOF-GRY');
    expect(SKU_CODE_PATTERN.test('MOD-SOF-GRY')).toBe(true);
    expect(SKU_CODE_PATTERN.test('-BAD')).toBe(false);
    expect(SKU_CODE_PATTERN.test('A')).toBe(false);
  });
});
