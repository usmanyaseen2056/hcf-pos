import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes, type InitialEntry } from 'react-router';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import type { Me, PermissionCode } from '../api/session';
import type { Category } from './api';
import { ProductFormPage } from './ProductFormPage';
import { pageAfterSave, photoNotSavedMessage, saveProduct } from './productSave';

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

/** Modern Sofa Set (calculations.md §5): Sofa and Loveseat sold alone, the Chair only in the set. */
function modernSofaSet(sizes: 1 | 2, allowPieceRemoval = false) {
  const pieces = [
    ['p-sofa', 'Sofa', true, '1699.99', 5],
    ['p-love', 'Loveseat', true, '1299.99', 3],
    ['p-chair', 'Chair', false, '799.99', 4],
  ] as const;
  return {
    id: 'prod-1',
    name: 'Modern Sofa Set',
    categoryId: SOFAS.id,
    supplierId: null,
    taxCategoryId: 't-gst',
    description: null,
    sellAs: 'SET',
    attributes: {},
    allowPieceRemoval,
    pieceRemovalRule: 'KEEP_SET_DISCOUNT',
    isActive: true,
    hasPhoto: false,
    pieces: pieces.map(([id, name, sellSeparately]) => ({
      id,
      key: id,
      name,
      dimensions: null,
      sellSeparately,
    })),
    variants: [{ id: 'v-grey', key: 'v-grey', name: 'Grey', isActive: true }],
    skus: pieces.map(([id, , , price, available]) => ({
      id: `sku-${id}`,
      variantKey: 'v-grey',
      pieceKey: id,
      code: `MOD-${id}`,
      price,
      cost: '100.00',
      lowStockLevel: 1,
      restockLevel: 3,
      isActive: true,
      stock: { showroom: 0, warehouse: available, available },
    })),
    setSizes: [
      {
        id: 's-full',
        name: 'Full set',
        price: '3599.99',
        isActive: true,
        components: pieces.map(([id]) => ({ pieceKey: id, quantity: 1 })),
      },
      ...(sizes === 2
        ? [
            {
              id: 's-two',
              name: 'Sofa + Loveseat',
              price: '2899.99',
              isActive: true,
              components: [
                { pieceKey: 'p-sofa', quantity: 1 },
                { pieceKey: 'p-love', quantity: 1 },
              ],
            },
          ]
        : []),
    ],
  };
}

function render(entry: InitialEntry, who: PermissionCode[], product?: object) {
  const qc = new QueryClient();
  qc.setQueryData(['categories'], [SOFAS]);
  qc.setQueryData(['suppliers'], []);
  qc.setQueryData(['tax-categories'], [{ id: 't-gst', name: 'GST', isTaxable: true }]);
  if (product) qc.setQueryData(['products', 'prod-1'], product);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route
            path="/inventory/new/set"
            element={<ProductFormPage me={me(who)} sellAs="SET" />}
          />
          <Route path="/inventory/products/:id" element={<ProductFormPage me={me(who)} />} />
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
      'Can be sold alone',
      'Tick if a customer can buy this piece without the set.',
      'Price for the full set (before GST)',
      'Can a customer buy this set with some pieces left out?',
      'Add each colour you sell. Then type how many of each piece you have.',
      'Show product codes',
      'Stock alerts (optional)',
      'Add piece',
    ])
      expect(html).toContain(text);
    expect(html).not.toContain('Sell separately');
    expect(html).not.toContain('If the customer removes a piece');
  });

  it('starts with 2 empty pieces, each "How many" 1', () => {
    expect(html).toContain('aria-label="Piece 1 name"');
    expect(html).toContain('aria-label="Piece 2 name"');
    expect(html).not.toContain('aria-label="Piece 3 name"');
    expect(
      html.match(/how many in the set" class="input qty-input" inputMode="numeric" value="1"/g),
    ).toHaveLength(2);
  });

  it('hides the multi-size table behind a link, and the product codes', () => {
    expect(html).toContain('This set also comes in another size (e.g. 4 chairs or 6 chairs)');
    expect(html).not.toContain('aria-label="Set sizes"');
    expect(html).not.toContain('<th>Product code</th>');
  });

  it('purchase cost only with SEE_COST_PROFIT', () => {
    expect(html).toContain('aria-label="Piece 1 purchase cost"');
    expect(render('/inventory/new/set', MANAGER)).not.toContain('Purchase cost');
  });
});

describe('Edit set: same layout', () => {
  it('"Price if sold alone" when ticked; the Chair (not sold alone) keeps a "Piece value" box', () => {
    const html = render('/inventory/products/prod-1', OWNER, modernSofaSet(1));
    expect(html).toContain('aria-label="Piece 1 price if sold alone"');
    expect(html).toContain('aria-label="Piece 2 price if sold alone"');
    expect(html).toContain('aria-label="Piece 3 piece value"');
    expect(html).not.toContain('aria-label="Piece 3 price if sold alone"');
    expect(html).toContain('>Piece value</label>');
  });

  it('shows the saving, the full sets per colour and the summary', () => {
    const html = render('/inventory/products/prod-1', OWNER, modernSofaSet(1));
    expect(html).toContain('Bought one by one: $3,799.97. Customer saves $199.98.');
    expect(html).toContain('You can sell 3 full sets in Grey.');
    expect(html).toContain(
      'Modern Sofa Set</strong> · 3 pieces · Grey · set price $3,599.99 · full sets in stock: 3',
    );
    expect(html).not.toContain('aria-label="Set sizes"');
  });

  it('a set that already has 2 sizes opens with the size table shown', () => {
    const html = render('/inventory/products/prod-1', OWNER, modernSofaSet(2));
    expect(html).toContain('aria-label="Set sizes"');
    expect(html).not.toContain('This set also comes in another size');
  });

  it('"Yes" to pieces left out: both choices with a worked example (calculations §5)', () => {
    const html = render('/inventory/products/prod-1', OWNER, modernSofaSet(1, true));
    // Without the Chair: 2,999.98 × 3,599.99 / 3,799.97 = 2,842.10; own prices 2,999.98.
    expect(html).toContain(
      'Keep the set discount<span class="muted"> — e.g. without the Chair they pay $2,842.10',
    );
    expect(html).toContain(
      'Charge each piece\'s own price<span class="muted"> — e.g. without the Chair they pay $2,999.98',
    );
  });

  it('after a failed photo: the edit page says the product is saved and the photo is not', () => {
    const reason = 'This photo is too large. Please choose one under 5 MB.';
    const html = render(
      { pathname: '/inventory/products/prod-1', state: { photoProblem: reason } },
      OWNER,
      modernSofaSet(1),
    );
    expect(html).toContain(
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
