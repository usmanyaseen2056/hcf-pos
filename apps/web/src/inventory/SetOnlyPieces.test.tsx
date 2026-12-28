/**
 * Pieces made in Add set (owner 2026-12-22): the sale screen shows the set, not the piece (unless
 * its exact name or SKU is searched), and Inventory lists the piece under its set with its own
 * stock, status and Edit button.
 */
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { tileMatches, type CatalogTile } from '../sales/api';
import type { InventoryRow, SetPieceStock } from './api';
import { ProductRows } from './InventoryPage';

const item = (
  name: string,
  code: string,
  onlyInSet: boolean,
): Extract<CatalogTile, { kind: 'ITEM' }> => ({
  kind: 'ITEM',
  key: code,
  skuId: code,
  productId: code,
  name,
  variant: 'Gold',
  code,
  category: 'Dining',
  hasPhoto: false,
  price: '199.00',
  available: 4,
  onlyInSet,
});
const chairs = item('Dinning Table — chairs', 'DIN-CHA-GLD', true);
const oslo = item('Oslo Coffee Table', 'OSL-TBL-WAL', false);

describe('sale screen tiles', () => {
  it('a piece sold only in its set has no tile while nothing is searched', () => {
    expect(tileMatches(chairs, '')).toBe(false);
    expect(tileMatches(oslo, '')).toBe(true);
  });

  it('part of its name or SKU does not show it; a product sold alone shows', () => {
    expect(tileMatches(chairs, 'chai')).toBe(false);
    expect(tileMatches(chairs, 'Dinning')).toBe(false);
    expect(tileMatches(chairs, 'DIN-CHA')).toBe(false);
    expect(tileMatches(oslo, 'osl')).toBe(true);
  });

  it('its exact SKU, exact name or exact piece name shows it (any capitals, extra spaces)', () => {
    expect(tileMatches(chairs, 'din-cha-gld')).toBe(true);
    expect(tileMatches(chairs, '  Dinning   Table — chairs ')).toBe(true);
    expect(tileMatches(chairs, 'Chairs')).toBe(true);
  });
});

const piece = (patch: Partial<SetPieceStock>): SetPieceStock => ({
  setItemId: 'si-1',
  itemId: 'p-chairs',
  name: 'Dinning Table — chairs',
  skuId: 's-1',
  code: 'DIN-CHA-GLD',
  variant: 'Gold',
  quantity: 4,
  priceInSet: '150.00',
  price: '150.00',
  cost: '70.00',
  lowStockLevel: 1,
  isActive: true,
  onlyInSet: true,
  showroom: 6,
  warehouse: 2,
  showroomDamaged: 1,
  warehouseDamaged: 0,
  damaged: 1,
  reserved: 0,
  available: 8,
  state: 'ok',
  ...patch,
});
const setRow: InventoryRow = {
  productId: 'p-set',
  variantId: 'v-gold',
  product: 'Dinning Table',
  variant: 'Gold',
  category: 'Dining',
  supplier: null,
  hasPhoto: false,
  sellAs: 'SET',
  contents: 'Set: 4 × Dinning Table — chairs + Oslo Coffee Table',
  active: true,
  openPieces: true,
  skus: [],
  showroom: 1,
  warehouse: 0,
  reserved: 0,
  available: 1,
  damaged: 0,
  state: 'low',
  pieces: [
    piece({}),
    piece({
      setItemId: 'si-2',
      itemId: 'p-oslo',
      name: 'Oslo Coffee Table',
      code: 'OSL-TBL-WAL',
      quantity: 1,
      onlyInSet: false,
      showroom: 1,
      warehouse: 0,
      showroomDamaged: 0,
      damaged: 0,
      available: 1,
      state: 'low',
    }),
  ],
  price: '899.00',
  piecesNow: null,
  cost: '350.00',
  allowPieceRemoval: true,
  pieceRemovalRule: 'INDIVIDUAL_PRICES',
};
const render = (open: boolean) =>
  renderToString(
    <MemoryRouter>
      <table>
        <tbody>
          <ProductRows row={setRow} seeCost canEdit open={open} onToggle={() => undefined} />
        </tbody>
      </table>
    </MemoryRouter>,
  );

describe('Inventory: the set is one row with its pieces under it', () => {
  it('closed: one row with an arrow to open it', () => {
    const html = render(false);
    expect(html).toContain('aria-label="Show pieces of Dinning Table · Gold"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('set-piece-');
  });

  it('open: each piece nested with its stock, status and Edit; the made piece has its numbers', () => {
    const html = render(true);
    expect(html).toContain('aria-label="Hide pieces of Dinning Table · Gold"');
    expect(html).toContain('data-testid="set-piece-DIN-CHA-GLD"');
    expect(html).toContain('data-testid="set-piece-OSL-TBL-WAL"');
    // Showroom counts the damaged unit too, like a row of its own.
    expect(html).toMatch(/data-testid="inventory-showroom-DIN-CHA-GLD"[^>]*>7</);
    expect(html).toMatch(/data-testid="inventory-cost-DIN-CHA-GLD"[^>]*>\$70\.00</);
    expect(html).toMatch(/1(<!-- -->)?\s*damaged/);
    expect(html).toContain('href="/inventory/products/p-chairs"');
    expect(html).toContain('aria-label="Edit Dinning Table — chairs"');
    // A product also sold alone keeps its own row, so no second set of test ids here.
    expect(html).not.toContain('inventory-showroom-OSL-TBL-WAL');
    expect(html).toContain('Also sold on its own');
    expect(html).toContain('pill--warn');
  });
});

describe('Inventory: badge for what a set charges when pieces are left out (client 2026-12-28)', () => {
  const html = (over: Partial<typeof setRow>) =>
    renderToString(
      <MemoryRouter>
        <table>
          <tbody>
            <ProductRows
              row={{ ...setRow, ...over }}
              seeCost
              canEdit
              open={false}
              onToggle={() => undefined}
            />
          </tbody>
        </table>
      </MemoryRouter>,
    );
  it('own price', () => {
    expect(html({})).toContain('>Pieces: own price</span>');
  });
  it('set discount', () => {
    expect(html({ pieceRemovalRule: 'KEEP_SET_DISCOUNT' })).toContain(
      '>Pieces: set discount</span>',
    );
  });
  it('no badge when the set is sold complete only', () => {
    expect(html({ allowPieceRemoval: false })).not.toContain('Pieces:');
  });
});
