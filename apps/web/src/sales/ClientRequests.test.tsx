/** Client change requests (2026-12-08): the screen rules, without a browser. */
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DeliveryWhenFields, slotOf, slotTimes, timeWindowProblem } from './DeliveryWhenFields';
import { supplierLabel } from '../purchasing/api';
import type { CartLine, CatalogTile } from './api';
import { DeliveryPeopleOptions } from './DeliveryPeopleOptions';
import { takenOf } from './PosPage';
import { setChoice } from './SetDialog';

/** Test Bistro Set (Walnut): Chair 129.00 × 4 + Small Table 349.00 × 1 → 799.00 (vector 6.4). */
const bistro = (
  rule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES',
): Extract<CatalogTile, { kind: 'SET' }> => ({
  kind: 'SET',
  key: 'v-walnut',
  variantId: 'v-walnut',
  productId: 'p-1',
  name: 'Test Bistro Set',
  variant: 'Walnut',
  category: 'Dining',
  hasPhoto: false,
  price: '799.00',
  available: 1,
  allowPieceRemoval: true,
  pieceRemovalRule: rule,
  setDiscount: '66.00',
  pieces: [
    {
      setItemId: 'chair',
      name: 'Chair',
      variant: 'Walnut',
      quantity: 4,
      priceInSet: '129.00',
      price: '129.00',
      skuId: 'sku-c',
      code: 'TST-CHR-WLN',
      available: 4,
    },
    {
      setItemId: 'table',
      name: 'Small Table',
      variant: 'Walnut',
      quantity: 1,
      priceInSet: '349.00',
      price: '349.00',
      skuId: 'sku-t',
      code: 'TST-TBL-WLN',
      available: 1,
    },
  ],
});

const setLine = (patch: Partial<Extract<CartLine, { kind: 'SET' }>> = {}): CartLine => ({
  kind: 'SET',
  variantId: 'v-walnut',
  removedSetItemIds: [],
  setItemQuantities: [],
  quantity: 1,
  discount: null,
  fulfilment: 'DELIVERY',
  ...patch,
});

describe('3. remove one piece of a set from the cart line (calculations §5)', () => {
  it('reads what the cart line takes: all, fewer, or removed', () => {
    expect(takenOf(setLine())).toEqual({});
    expect(
      takenOf(
        setLine({
          removedSetItemIds: ['table'],
          setItemQuantities: [{ setItemId: 'chair', quantity: 3 }],
        }),
      ),
    ).toEqual({ table: 0, chair: 3 });
    expect(
      takenOf({ kind: 'ITEM', skuId: 's', quantity: 1, discount: null, fulfilment: 'PICKUP' }),
    ).toEqual({});
  });

  it('one chair less: 3 of 4 chairs with the table', () => {
    const { price, line } = setChoice(bistro('KEEP_SET_DISCOUNT'), { chair: 3 });
    // T = 3 × 129 + 349 = 736.00; round2(736 × 799 / 865) = 679.84
    expect(price).toBe('679.84');
    expect(line).toMatchObject({
      removedSetItemIds: [],
      setItemQuantities: [{ setItemId: 'chair', quantity: 3 }],
    });
  });

  it('vector 5.6 / 5.7: 3 of 4 chairs, table removed', () => {
    const taken = takenOf(setLine({ removedSetItemIds: ['table'], setItemQuantities: [] }));
    expect(setChoice(bistro('KEEP_SET_DISCOUNT'), { ...taken, chair: 3 }).price).toBe('357.47');
    expect(setChoice(bistro('INDIVIDUAL_PRICES'), { ...taken, chair: 3 }).price).toBe('387.00');
  });

  it('putting everything back is the full set price again (5.1-style)', () => {
    expect(setChoice(bistro('KEEP_SET_DISCOUNT'), { chair: 4, table: 1 }).price).toBe('799.00');
  });

  it('nothing left is refused (5.5): no price, the cart keeps the last piece', () => {
    expect(setChoice(bistro('KEEP_SET_DISCOUNT'), { chair: 0, table: 0 }).price).toBeNull();
  });
});

describe('7. suppliers: company name first, contact person second', () => {
  it('labels', () => {
    expect(supplierLabel({ name: 'Westwood Furniture Ltd.', contactName: 'Raj Patel' })).toBe(
      'Westwood Furniture Ltd. — Raj Patel',
    );
    expect(supplierLabel({ name: 'Westwood Furniture Ltd.', contactName: null })).toBe(
      'Westwood Furniture Ltd.',
    );
  });
});

describe('8. delivery companies are listed first when choosing who delivers', () => {
  it('groups companies and our drivers', () => {
    const html = renderToString(
      <select>
        <DeliveryPeopleOptions
          people={[
            { id: '1', name: 'Ali R.', kind: 'IN_HOUSE' },
            { id: '2', name: 'Swift Movers Ltd.', kind: 'COMPANY' },
          ]}
        />
      </select>,
    );
    expect(html.indexOf('Delivery companies')).toBeGreaterThan(-1);
    expect(html.indexOf('Swift Movers Ltd.')).toBeLessThan(html.indexOf('Ali R.'));
    expect(html).toContain('Our drivers');
  });
});

describe('delivery time window (owner, 2026-12-09)', () => {
  it('"To" must be later than "From"; one box alone or both empty is fine', () => {
    expect(timeWindowProblem('10:00', '14:00')).toBeNull();
    expect(timeWindowProblem('14:00', '10:00')).toBe(
      'The "To" time must be later than the "From" time.',
    );
    expect(timeWindowProblem('10:00', '10:00')).not.toBeNull();
    expect(timeWindowProblem('10:00', '')).toBeNull();
    expect(timeWindowProblem('', '')).toBeNull();
  });

  it('each quick slot gives its times; "Any time" and "Custom…" start empty', () => {
    expect(slotTimes('any')).toEqual({ from: '', to: '' });
    expect(slotTimes('morning')).toEqual({ from: '09:00', to: '12:00' });
    expect(slotTimes('afternoon')).toEqual({ from: '12:00', to: '16:00' });
    expect(slotTimes('evening')).toEqual({ from: '16:00', to: '20:00' });
    expect(slotTimes('custom')).toEqual({ from: '', to: '' });
  });

  it('saved times are shown as their slot, anything else as Custom', () => {
    expect(slotOf('', '')).toBe('any');
    expect(slotOf('09:00', '12:00')).toBe('morning');
    expect(slotOf('12:00', '16:00')).toBe('afternoon');
    expect(slotOf('16:00', '20:00')).toBe('evening');
    expect(slotOf('10:00', '14:00')).toBe('custom');
    expect(slotOf('09:00', '')).toBe('custom');
  });

  const when = (p: { date: string; from?: string; to?: string; showTimes?: boolean }) =>
    renderToString(
      <DeliveryWhenFields
        idPrefix="t"
        dateLabel="Delivery date"
        date={p.date}
        onDate={() => {}}
        from={p.from ?? ''}
        to={p.to ?? ''}
        onTimes={() => {}}
        showTimes={p.showTimes}
      />,
    );

  it('no date: the time window waits ("Pick a date first"), no time boxes, no fake value', () => {
    const html = when({ date: '' });
    expect(html).toContain('Pick a date first');
    expect(html).toMatch(/<select[^>]*disabled/);
    expect(html).not.toContain('type="time"');
  });

  it('a quick slot shows no time boxes; saved custom times show From and To with 15-minute steps', () => {
    expect(when({ date: '2026-12-20', from: '09:00', to: '12:00' })).not.toContain('type="time"');
    const html = when({ date: '2026-12-20', from: '14:00', to: '10:00' });
    expect(html.match(/type="time"/g)).toHaveLength(2);
    expect(html).toContain('step="900"');
    expect(html).toContain('The &quot;To&quot; time must be later than the &quot;From&quot; time.');
  });

  it('pickup: only the date', () => {
    const html = when({ date: '2026-12-20', showTimes: false });
    expect(html).not.toContain('Time window');
  });
});
