import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes, type InitialEntry } from 'react-router';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import type { Me, PermissionCode } from '../api/session';
import type { Category } from './api';
import { ProductFormPage } from './ProductFormPage';
import { pageAfterSave, photoNotSavedMessage, saveProduct } from './productSave';
import { SetFormPage } from './SetFormPage';

const OWNER: PermissionCode[] = ['PRODUCTS_MANAGE', 'SEE_COST_PROFIT', 'STOCK_MANAGE'];
const MANAGER: PermissionCode[] = ['PRODUCTS_MANAGE', 'STOCK_MANAGE'];
const me = (permissions: PermissionCode[]): Me => ({
  user: { id: 'u1', fullName: 'Owner', initials: 'OW', role: 'Owner' },
  workstation: 'PC-1',
  permissions,
  locked: false,
  mustChangePassword: false,
  allPermissions: {} as Me['allPermissions'],
});

const SOFAS: Category = {
  id: 'c-sofas',
  name: 'Sofas',
  isActive: true,
  usesDimensions: true,
  sizeOptions: [],
  products: 1,
  attributes: [],
};

function render(entry: InitialEntry, who: PermissionCode[], product?: object, setDetail?: object) {
  const qc = new QueryClient();
  qc.setQueryData(['categories'], [SOFAS]);
  qc.setQueryData(['suppliers'], []);
  qc.setQueryData(['tax-categories'], [{ id: 't-gst', name: 'GST', isTaxable: true }]);
  if (product) qc.setQueryData(['products', 'prod-1'], product);
  if (setDetail) qc.setQueryData(['sets', 'prod-1'], setDetail);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/inventory/new/set" element={<SetFormPage me={me(who)} />} />
          <Route path="/inventory/products/:id" element={<ProductFormPage me={me(who)} />} />
          <Route path="/inventory/sets/:id" element={<SetFormPage me={me(who)} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
    .replaceAll('<!-- -->', '')
    .replaceAll('&#x27;', "'");
}

describe('Add set: one page, four numbered cards, plain words', () => {
  const html = render('/inventory/new/set', OWNER);

  it('has the four cards in order', () => {
    const order = [
      'About the set',
      'What comes in the set?',
      'Set price',
      'Colours and opening stock',
    ].map((t) => html.indexOf(`</span>${t}</h2>`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('uses the new labels, help lines and placeholders', () => {
    for (const text of [
      'placeholder="e.g. Milano Living Room Set"',
      'Add each piece the customer gets. Example: 1 Sofa, 1 Loveseat, 2 Chairs.',
      'placeholder="e.g. Sofa"',
      'How many in the set',
      'Price if sold alone',
      'Price for the full set (before GST)',
      'Can a customer buy this set with some pieces left out?',
      'Add each colour you sell. For a product you already sell, choose which of its colours goes',
      'Show product codes',
      'Stock alerts (optional)',
      'Add piece',
    ])
      expect(html).toContain(text);
    expect(html).not.toContain('Sell separately');
    // Every piece is its own product, sold alone too (calculations §18; owner 2026-12-09).
    expect(html).not.toContain('Can be sold alone');
    expect(html).not.toContain('If the customer removes a piece');
  });

  it('starts with 2 empty pieces, each "How many" 1', () => {
    expect(html).toContain('aria-label="Piece 1 name"');
    expect(html).toContain('aria-label="Piece 2 name"');
    expect(html).not.toContain('aria-label="Piece 3 name"');
    // One colour to start, and the last colour can never be removed.
    expect(html).toContain('aria-label="Colour 1"');
    expect(html).not.toContain('aria-label="Remove Colour 1"');
    expect(
      html.match(
        /how many in the set" class="input qty-input" inputMode="numeric" data-field="piece-qty-[^"]+" value="1"/g,
      ),
    ).toHaveLength(2);
  });

  it('one set price only (no other sizes); product codes hidden', () => {
    // Owner 2026-12-09: a set has one price (calculations §18), no "another size".
    expect(html).not.toContain('This set also comes in another size');
    expect(html).not.toContain('aria-label="Set sizes"');
    expect(html).not.toContain('<th>Product code</th>');
  });

  it('purchase cost only with SEE_COST_PROFIT', () => {
    expect(html).toContain('aria-label="Piece 1 purchase cost"');
    expect(render('/inventory/new/set', MANAGER)).not.toContain('Purchase cost');
  });

  it('each piece: a new product or one the shop already sells (owner 2026-12-22)', () => {
    expect(html.match(/>A new product</g)).toHaveLength(2);
    expect(html.match(/>A product I already sell</g)).toHaveLength(2);
  });
});

/** Modern Sofa Set as GET /sets/:id sends it: two pieces the shop sells, in Grey and Beige. */
function modernSofaSet(allowPieceRemoval = false) {
  const colour = (skuId: string, variant: string, price: string, showroom: number) => ({
    skuId,
    variant,
    code: skuId.toUpperCase(),
    price,
    cost: '700.00',
    isActive: true,
    showroom,
    warehouse: 2,
    available: showroom + 2,
  });
  return {
    id: 'prod-1',
    name: 'Modern Sofa Set',
    categoryId: SOFAS.id,
    taxCategoryId: 't-gst',
    description: null,
    attributes: {},
    allowPieceRemoval,
    pieceRemovalRule: 'KEEP_SET_DISCOUNT',
    isActive: true,
    hasPhoto: false,
    setDiscount: null,
    items: [
      {
        id: 'set-item-1',
        itemId: 'p-sofa',
        name: 'Modern Sofa Set — Sofa',
        itemActive: true,
        quantity: 1,
        colours: [
          colour('sku-sofa-grey', 'Grey', '1699.99', 3),
          colour('sku-sofa-beige', 'Beige', '1799.99', 1),
        ],
      },
      {
        id: 'set-item-2',
        itemId: 'p-chair',
        name: 'Modern Sofa Set — Chair',
        itemActive: true,
        quantity: 2,
        colours: [colour('sku-chair-grey', 'Grey', '799.99', 4)],
      },
    ],
    versions: [
      {
        id: 'v-grey',
        name: 'Grey',
        isActive: true,
        skus: { 'p-sofa': 'sku-sofa-grey', 'p-chair': 'sku-chair-grey' },
        setPrice: '3000.00',
        available: 2,
      },
      {
        id: 'v-beige',
        name: 'Beige',
        isActive: true,
        skus: { 'p-sofa': 'sku-sofa-beige', 'p-chair': 'sku-chair-grey' },
        setPrice: '3150.00',
        available: 1,
      },
    ],
  };
}

describe('Edit set (owner 2026-12-22)', () => {
  const html = render('/inventory/sets/prod-1', OWNER, undefined, modernSofaSet());

  it('pieces are shown, not edited here: name, price and cost change on the item page', () => {
    expect(html).toContain('Modern Sofa Set — Sofa');
    expect(html).not.toContain('aria-label="Piece 1 name"');
    expect(html).not.toContain('aria-label="Piece 1 price if sold alone"');
    expect(html).not.toContain('aria-label="Piece 1 purchase cost"');
    expect(html).toContain('href="/inventory/products/p-sofa"');
    expect(html).toContain('Edit item');
    // The sofa's colours have different prices: both are shown.
    expect(html).toContain('$1,699.99 – $1,799.99');
    // How many is still changed here.
    expect(html).toContain(
      'aria-label="Piece 2 how many in the set" class="input qty-input" inputMode="numeric" data-field="piece-qty-p-chair" value="2"',
    );
  });

  it('one set price per colour, as saved', () => {
    expect(html).toContain('aria-label="Set price — Grey (before GST)"');
    expect(html).toContain('aria-label="Set price — Beige (before GST)"');
    expect(html).toContain('value="3000.00"');
    expect(html).toContain('value="3150.00"');
    // Grey: 1,699.99 + 2 × 799.99 = 3,299.97 one by one; Beige 3,399.97.
    expect(html).toContain('Bought one by one: $3,299.97. Customer saves $299.97.');
    expect(html).toContain('Bought one by one: $3,399.97. Customer saves $249.97.');
    // Grey: sofa 5 available, chairs 6 / 2 = 3 → 3 sets; Beige: sofa 3 → 3 sets.
    expect(html).toContain('You can sell 3 full sets in Grey.');
    expect(html).toContain(
      'Modern Sofa Set</strong> · 2 pieces · Grey · set price $3,000.00 · full sets in stock: 3',
    );
  });

  it('the real stock of each colour is shown, never 0 by default', () => {
    expect(html).toContain('data-testid="stock-showroom-Grey Sofa">3<');
    expect(html).toContain('data-testid="stock-showroom-Beige Sofa">1<');
    expect(html).toContain('data-testid="stock-warehouse-Grey Chair">2<');
  });

  it('saved colours cannot be removed; their colour of each piece is chosen', () => {
    expect(html).not.toContain('aria-label="Remove Grey"');
    expect(html).toContain('aria-label="Colour of Beige Sofa"');
    expect(html).toContain('+ New colour “Beige”');
  });

  it('a manager sees no cost', () => {
    const manager = render('/inventory/sets/prod-1', MANAGER, undefined, modernSofaSet());
    expect(manager).not.toContain('Purchase cost');
    expect(manager).not.toContain('Set cost');
  });

  it('"Yes" to pieces left out: own price first (recommended), then the live table (client 2026-12-28)', () => {
    const yes = render('/inventory/sets/prod-1', OWNER, undefined, modernSofaSet(true));
    expect(yes.indexOf('Each piece at its own price <strong>(recommended)</strong>')).toBeLessThan(
      yes.indexOf('Give the set discount even when pieces are left out'),
    );
    // This set keeps the discount. Grey: Sofa alone = 1,699.99 × 3,000.00 / 3,299.97 = 1,545.46.
    expect(yes).toContain('A customer buying one piece alone pays (set discount given):');
    expect(yes).toContain(
      '<td>Sofa alone</td><td class="num">$1,545.46</td><td>customer saves $154.53</td>',
    );
    expect(yes).toContain(
      '<td>One Chair alone</td><td class="num">$727.27</td><td>customer saves $72.72</td>',
    );
  });

  it('after a failed photo: the edit page says the set is saved and the photo is not', () => {
    const reason = 'This photo is too large. Please choose one under 5 MB.';
    const page = render(
      { pathname: '/inventory/sets/prod-1', state: { photoProblem: reason } },
      OWNER,
      undefined,
      modernSofaSet(),
    );
    expect(page).toContain(
      'Product saved. The photo was not saved: This photo is too large. Please choose one under 5 MB. Choose another photo.',
    );
    expect(photoNotSavedMessage(reason)).toBe(
      'Product saved. The photo was not saved: This photo is too large. Please choose one under 5 MB. Choose another photo.',
    );
  });
});

describe('saving: the photo can fail without making a second product', () => {
  const photo = new File([new Uint8Array(10)], 'sofa.jpg', { type: 'image/jpeg' });
  const small = new File([new Uint8Array(3)], 'sofa.jpg', { type: 'image/jpeg' });

  function fakeApi(photoFails: boolean) {
    const calls: { path: string; method: string; body: unknown }[] = [];
    const call = (path: string, options: { method?: string; body?: unknown } = {}) => {
      calls.push({ path, method: options.method ?? 'GET', body: options.body });
      if (path.endsWith('/photo') && photoFails)
        return Promise.reject(new ApiError(413, 'FILE_TOO_LARGE', 'File too large'));
      return Promise.resolve({ id: 'new-1' });
    };
    return { calls, call: call as never };
  }

  it('the shrunk photo is what is sent', async () => {
    const { calls, call } = fakeApi(false);
    const result = await saveProduct(null, { name: 'x' }, photo, {
      call,
      shrink: () => Promise.resolve(small),
    });
    expect(result).toEqual({ id: 'new-1', photoProblem: null });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /products',
      'POST /products/new-1/photo',
    ]);
    expect((calls[1]!.body as FormData).get('photo')).toBe(small);
    expect(pageAfterSave(result)).toEqual({ path: '/inventory' });
  });

  it('photo fails → the edit page of that product; Save again UPDATES it', async () => {
    const { calls, call } = fakeApi(true);
    const first = await saveProduct(null, { name: 'x' }, photo, {
      call,
      shrink: () => Promise.resolve(small),
    });
    expect(first).toEqual({
      id: 'new-1',
      photoProblem: 'This photo is too large. Please choose one under 5 MB.',
    });
    const next = pageAfterSave(first);
    expect(next.path).toBe('/inventory/products/new-1');

    // The edit page has the id: the second Save is a PUT, never a second POST /products.
    await saveProduct('new-1', { name: 'x' }, null, { call });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /products',
      'POST /products/new-1/photo',
      'PUT /products/new-1',
    ]);
  });

  it('a photo that cannot be opened is reported the same way', async () => {
    const { call } = fakeApi(false);
    const result = await saveProduct(null, {}, photo, {
      call,
      shrink: () => Promise.reject(new Error('This photo could not be opened.')),
    });
    expect(result.photoProblem).toBe('This photo could not be opened.');
  });
});
