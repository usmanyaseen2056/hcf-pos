import { describe, expect, it } from 'vitest';
import {
  cancelPiecesLines,
  cancelledText,
  creditReason,
  deliveredText,
  shownPieces,
} from './CancelPiecesDialog';
import type { CancelPiecesPreview, InvoiceDetail } from './api';

const preview = (over: Partial<CancelPiecesPreview>): CancelPiecesPreview => ({
  lines: [],
  deliveryOffered: false,
  deliveryRefund: '0.00',
  subtotal: '314.10',
  taxTotal: '15.71',
  total: '329.81',
  toBalance: '0.00',
  back: '0.00',
  newBalance: '0.00',
  financeSale: false,
  refunds: [],
  storeCredit: '0.00',
  ...over,
});

describe('Cancel some pieces: what the screen says before confirming (client 2026-12-28)', () => {
  it('22.1 the credit lowers the balance', () => {
    expect(cancelPiecesLines(preview({ toBalance: '329.81', newBalance: '946.90' }))).toEqual([
      '$329.81 off the balance still owed',
      'New amount due: $946.90',
    ]);
  });
  it('22.3 / 22.4 money back: cash rounded, store credit', () => {
    expect(
      cancelPiecesLines(
        preview({
          back: '329.81',
          refunds: [
            {
              method: 'CASH',
              label: 'Cash',
              amount: '229.81',
              cashRounding: '-0.01',
              refund: '229.80',
            },
            {
              method: 'ETRANSFER',
              label: 'e-Transfer',
              amount: '0.00',
              cashRounding: '0.00',
              refund: '0.00',
            },
          ],
          storeCredit: '100.00',
        }),
      ),
    ).toEqual([
      '$229.80 back by cash ($229.81, rounded to 5¢)',
      '$0.00 back by e-Transfer',
      '$100.00 to store credit',
      'New amount due: $0.00',
    ]);
  });
  it('labels', () => {
    expect(creditReason('PIECES_CANCELLED')).toBe('pieces cancelled');
    expect(creditReason('RETURN')).toBe('return');
    const line = (kind: string, comps: [string, number][]) =>
      ({
        kind,
        components: comps.map(([pieceName, cancelledQty]) => ({ pieceName, cancelledQty })),
      }) as unknown as InvoiceDetail['lines'][number];
    expect(cancelledText(line('ITEM', [['Oslo', 1]]))).toBe('1 cancelled');
    expect(
      cancelledText(
        line('SET', [
          ['Sofa', 0],
          ['Chair', 1],
        ]),
      ),
    ).toBe('Chair: 1 cancelled');
  });
});

describe('Cancel some pieces: which pieces are listed (owner 2026-12-28)', () => {
  const piece = (cancellable: number, outForDelivery: number) =>
    ({ componentId: `${cancellable}-${outForDelivery}`, cancellable, outForDelivery }) as never;
  it('cancellable pieces (also on a scheduled delivery) and pieces out for delivery (greyed)', () => {
    expect(shownPieces([piece(1, 0), piece(0, 1), piece(0, 0)]).map((p) => p.componentId)).toEqual([
      '1-0',
      '0-1',
    ]);
  });
});

describe('the items table "Delivered" cell (owner 2026-12-30)', () => {
  const c = (quantity: number, deliveredQty: number, cancelledQty: number) => ({
    quantity,
    deliveredQty,
    cancelledQty,
  });
  it('a cancelled unit says "Cancelled", never "Yes"', () => {
    expect(deliveredText([c(1, 0, 1)], false)).toBe('Cancelled');
    expect(deliveredText([c(1, 0, 1), c(1, 0, 1)], false)).toBe('Cancelled');
    expect(deliveredText([c(2, 1, 1)], false)).toBe('Yes · 1 cancelled');
    expect(deliveredText([c(1, 1, 0), c(1, 0, 1)], false)).toBe('Yes · some pieces cancelled');
  });
  it('otherwise as before', () => {
    expect(deliveredText([c(1, 1, 0)], false)).toBe('Yes');
    expect(deliveredText([c(2, 1, 0)], false)).toBe('Partly');
    expect(deliveredText([c(1, 0, 0)], false)).toBe('Not yet');
    expect(deliveredText([c(1, 0, 0)], true)).toBe('—');
  });
});
