import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CatalogTile } from './api';
import { duplicateQuery } from './CustomerDialog';
import { SetDialog, setChoice, SOLD_COMPLETE, type Taken } from './SetDialog';

/** Test Bistro Set (Walnut): Chair 129.00 × 4 + Small Table 349.00 × 1, set price 799.00. */
const bistro = (
  rule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES' = 'KEEP_SET_DISCOUNT',
  allowPieceRemoval = true,
): Extract<CatalogTile, { kind: 'SET' }> => ({
  kind: 'SET',
  key: 's|v',
  setSizeId: 'size-1',
  variantId: 'v-walnut',
  productId: 'p-1',
  name: 'Test Bistro Set',
  sizeName: 'Full set',
  variant: 'Walnut',
  category: 'Dining',
  hasPhoto: false,
  price: '799.00',
  available: 1,
  allowPieceRemoval,
  pieceRemovalRule: rule,
  pieces: [
    {
      pieceId: 'chair',
      name: 'Chair',
      quantity: 4,
      price: '129.00',
      skuId: 'sku-c',
      code: 'TST-CHR-WLN',
      available: 4,
      sellSeparately: true,
    },
    {
      pieceId: 'table',
      name: 'Small Table',
      quantity: 1,
      price: '349.00',
      skuId: 'sku-t',
      code: 'TST-SML-WLN',
      available: 1,
      sellSeparately: true,
    },
  ],
});

const render = (tile = bistro(), initial: Taken = {}, canRemove = true) =>
  renderToString(
    <SetDialog
      tile={tile}
      canRemove={canRemove}
      initial={initial}
      onClose={() => undefined}
      onAdd={() => undefined}
    />,
  )
    .replaceAll('<!-- -->', '')
    .replaceAll('&#x27;', "'");

describe('set dialog: take fewer of a piece (3 of 4 chairs)', () => {
  it('b) keep the set discount: 3 of 4 chairs, no table → 357.47 (calculations 5.6)', () => {
    const { price, line } = setChoice(bistro(), { chair: 3, table: 0 });
    expect(price).toBe('357.47');
    expect(line).toMatchObject({
      kind: 'SET',
      removedPieceIds: ['table'],
      pieceQuantities: [{ pieceId: 'chair', quantity: 3 }],
      quantity: 1,
    });
  });

  it("c) each piece's own price: 3 of 4 chairs → 387.00 (5.7)", () => {
    expect(setChoice(bistro('INDIVIDUAL_PRICES'), { chair: 3, table: 0 }).price).toBe('387.00');
  });

  it('the full set: 799.00, nothing removed or lowered; nothing taken: no price', () => {
    const full = setChoice(bistro(), {});
    expect(full.price).toBe('799.00');
    expect(full.line).toMatchObject({ removedPieceIds: [], pieceQuantities: [] });
    expect(setChoice(bistro(), { chair: 0, table: 0 }).price).toBeNull();
  });

  it('shows a − n of N + stepper for the chairs (1 … 4), a plain row for the single table', () => {
    const html = render(bistro(), { chair: 3, table: 0 });
    expect(html).toContain('data-testid="taken-chair">3 of 4</span>');
    expect(html).toContain('aria-label="Fewer Chair"');
    expect(html).toContain('aria-label="More Chair"');
    expect(html).toContain('aria-label="Put back Small Table"');
    expect(html).not.toContain('taken-table');
    expect(html).toContain('data-testid="set-price">$357.47</span>');
    // 3 chairs × 129.00 on the chair row.
    expect(html).toContain('$387.00');
  });

  it('the stepper stops at 1 and at 4', () => {
    const disabled = (html: string, label: string) =>
      new RegExp(`<button[^>]*aria-label="${label}"[^>]*disabled=""`).test(html);
    const one = render(bistro(), { chair: 1 });
    expect(disabled(one, 'Fewer Chair')).toBe(true);
    expect(disabled(one, 'More Chair')).toBe(false);
    const four = render(bistro(), {});
    expect(four).toContain('4 of 4');
    expect(disabled(four, 'More Chair')).toBe(true);
    expect(disabled(four, 'Fewer Chair')).toBe(false);
  });

  it('a set sold complete: no stepper, and it says how to sell some pieces', () => {
    const html = render(bistro('KEEP_SET_DISCOUNT', false), {}, false);
    expect(html).toContain(SOLD_COMPLETE);
    expect(SOLD_COMPLETE).toBe(
      'This set is sold complete. To sell some pieces, use the single pieces (search the piece name).',
    );
    expect(html).not.toContain('Fewer Chair');
  });
});

describe('new customer: the duplicate check', () => {
  it('asks by phone (7+ digits) and / or email; nothing to ask otherwise', () => {
    expect(duplicateQuery('(403) 555-0142', '')).toBe(
      '/customers/duplicates?phone=%28403%29+555-0142',
    );
    expect(duplicateQuery('', 'sarah@example.com')).toBe(
      '/customers/duplicates?email=sarah%40example.com',
    );
    expect(duplicateQuery('555', 'no-at-sign')).toBeNull();
  });
});
