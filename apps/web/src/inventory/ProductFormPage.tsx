import {
  formatDimensions,
  formatMoney,
  isInches,
  money,
  parseDimensions,
  restockLevelProblem,
  setAvailableQuantity,
  setSummary,
  suggestSkuCode,
  titleCase,
} from '@hcf/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import type { Me } from '../api/session';
import { LoadState } from '../settings/common';
import { STOCK_LISTS, useCategories, useSuppliers, useTaxCategories, type Category } from './api';

interface Piece {
  id?: string;
  key: string;
  name: string;
  /** Width × depth × height in inches, as typed ("" = not given). */
  width: string;
  depth: string;
  height: string;
  /** Categories that use sizes (Beds): the size instead of W × D × H ("" = not given). */
  size: string;
  sellSeparately: boolean;
  /** Sets: the same for every colour of this piece. */
  price: string;
  cost: string;
}
interface Variant {
  id?: string;
  key: string;
  name: string;
  isActive: boolean;
}
interface Sku {
  id?: string;
  code: string;
  price: string;
  cost: string;
  lowStockLevel: string;
  /** "Re-stock to": empty = not set. */
  restockLevel: string;
  isActive: boolean;
  openingShowroom: string;
  openingWarehouse: string;
  stock?: { showroom: number; warehouse: number; available: number };
  /** Typed by hand: no longer follows the finish name / the defaults. */
  codeTouched?: boolean;
  priceTouched?: boolean;
  costTouched?: boolean;
}
interface SetSize {
  id?: string;
  key: string;
  name: string;
  price: string;
  isActive: boolean;
  qty: Record<string, string>;
}
interface FormState {
  name: string;
  categoryId: string;
  supplierId: string;
  newSupplierName: string;
  taxCategoryId: string;
  description: string;
  isActive: boolean;
  attributes: Record<string, string>;
  allowPieceRemoval: boolean;
  pieceRemovalRule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES';
  pieces: Piece[];
  variants: Variant[];
  skus: Record<string, Sku>;
  setSizes: SetSize[];
}

interface ProductDetail {
  id: string;
  name: string;
  categoryId: string;
  supplierId: string | null;
  taxCategoryId: string;
  description: string | null;
  sellAs: 'SINGLE' | 'SET';
  attributes: Record<string, string | number>;
  allowPieceRemoval: boolean;
  pieceRemovalRule: FormState['pieceRemovalRule'];
  isActive: boolean;
  hasPhoto: boolean;
  pieces: {
    id: string;
    key: string;
    name: string;
    dimensions: string | null;
    sellSeparately: boolean;
  }[];
  variants: { id: string; key: string; name: string; isActive: boolean }[];
  skus: {
    id: string;
    variantKey: string;
    pieceKey: string;
    code: string;
    price: string;
    cost?: string;
    lowStockLevel: number;
    restockLevel: number;
    isActive: boolean;
    stock: { showroom: number; warehouse: number; available: number };
  }[];
  setSizes: {
    id: string;
    name: string;
    price: string;
    isActive: boolean;
    components: { pieceKey: string; quantity: number }[];
  }[];
}

const MAIN = 'main';
const skuKey = (variantKey: string, pieceKey: string) => `${variantKey}|${pieceKey}`;
const emptySku = (price = '', cost = ''): Sku => ({
  code: '',
  price,
  cost,
  lowStockLevel: '1',
  restockLevel: '3',
  isActive: true,
  openingShowroom: '0',
  openingWarehouse: '0',
});
/** A share as a percentage with one decimal, rounded once (154 of 249 → 61.8, not 61.85 → 61.9). */
const percent = (part: { toString(): string }, whole: { toString(): string }) =>
  money(part.toString()).dividedBy(money(whole.toString())).times(100).toFixed(1);
const isAmount = (v: string) => /^\d{1,8}(\.\d{1,2})?$/.test(v.trim());
const whole = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : 0);
/** Whole numbers as typed, without leading zeros ("08" → "8"). */
const int = (v: string) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
/** Amounts as typed, without leading zeros ("0249.50" → "249.50", "0.5" stays). */
const amt = (v: string) => v.replace(/[^\d.]/g, '').replace(/^0+(?=\d)/, '');

let nextKey = 0;
const newKey = (prefix: string) => `${prefix}${(nextKey += 1)}`;

function blankForm(sellAs: 'SINGLE' | 'SET'): FormState {
  const v = newKey('v');
  if (sellAs === 'SINGLE') {
    return {
      name: '',
      categoryId: '',
      supplierId: '',
      newSupplierName: '',
      taxCategoryId: '',
      description: '',
      isActive: true,
      attributes: {},
      allowPieceRemoval: false,
      pieceRemovalRule: 'KEEP_SET_DISCOUNT',
      pieces: [
        {
          key: MAIN,
          name: '',
          width: '',
          depth: '',
          height: '',
          size: '',
          sellSeparately: true,
          price: '',
          cost: '',
        },
      ],
      variants: [{ key: v, name: '', isActive: true }],
      skus: { [skuKey(v, MAIN)]: emptySku() },
      setSizes: [],
    };
  }
  const p1 = newKey('p');
  const p2 = newKey('p');
  return {
    name: '',
    categoryId: '',
    supplierId: '',
    newSupplierName: '',
    taxCategoryId: '',
    description: '',
    isActive: true,
    attributes: {},
    allowPieceRemoval: false,
    pieceRemovalRule: 'KEEP_SET_DISCOUNT',
    pieces: [
      {
        key: p1,
        name: '',
        width: '',
        depth: '',
        height: '',
        size: '',
        sellSeparately: true,
        price: '',
        cost: '',
      },
      {
        key: p2,
        name: '',
        width: '',
        depth: '',
        height: '',
        size: '',
        sellSeparately: true,
        price: '',
        cost: '',
      },
    ],
    variants: [{ key: v, name: '', isActive: true }],
    skus: { [skuKey(v, p1)]: emptySku(), [skuKey(v, p2)]: emptySku() },
    setSizes: [
      {
        key: newKey('s'),
        name: 'Full set',
        price: '',
        isActive: true,
        qty: { [p1]: '1', [p2]: '1' },
      },
    ],
  };
}

function fromDetail(d: ProductDetail): FormState {
  const sku = (v: string, p: string) => d.skus.find((s) => s.variantKey === v && s.pieceKey === p);
  const skus: Record<string, Sku> = {};
  for (const s of d.skus) {
    skus[skuKey(s.variantKey, s.pieceKey)] = {
      id: s.id,
      code: s.code,
      price: s.price,
      cost: s.cost ?? '',
      lowStockLevel: String(s.lowStockLevel),
      restockLevel: s.restockLevel > 0 ? String(s.restockLevel) : '',
      isActive: s.isActive,
      openingShowroom: '0',
      openingWarehouse: '0',
      stock: s.stock,
    };
  }
  return {
    name: d.name,
    categoryId: d.categoryId,
    supplierId: d.supplierId ?? '',
    newSupplierName: '',
    taxCategoryId: d.taxCategoryId,
    description: d.description ?? '',
    isActive: d.isActive,
    attributes: Object.fromEntries(Object.entries(d.attributes).map(([k, v]) => [k, String(v)])),
    allowPieceRemoval: d.allowPieceRemoval,
    pieceRemovalRule: d.pieceRemovalRule,
    pieces: d.pieces.map((p) => {
      const first = d.variants.map((v) => sku(v.id, p.id)).find(Boolean);
      return {
        id: p.id,
        key: d.sellAs === 'SINGLE' ? MAIN : p.key,
        name: p.name,
        ...(parseDimensions(p.dimensions ?? '') ?? { width: '', depth: '', height: '' }),
        // Not W × D × H: the size of a category that uses sizes (Beds).
        size: p.dimensions && !parseDimensions(p.dimensions) ? p.dimensions : '',
        sellSeparately: p.sellSeparately,
        price: first?.price ?? '',
        cost: first?.cost ?? '',
      };
    }),
    variants: d.variants.map((v) => ({ id: v.id, key: v.key, name: v.name, isActive: v.isActive })),
    skus:
      d.sellAs === 'SINGLE'
        ? Object.fromEntries(
            Object.entries(skus).map(([k, s]) => [skuKey(k.split('|')[0]!, MAIN), s]),
          )
        : skus,
    setSizes: d.setSizes.map((s) => ({
      id: s.id,
      key: s.id,
      name: s.name,
      price: s.price,
      isActive: s.isActive,
      qty: Object.fromEntries(s.components.map((c) => [c.pieceKey, String(c.quantity)])),
    })),
  };
}

/** Add / edit product (ProductEdit, AddProductSet and AddProductDining mock-ups). */
export function ProductFormPage({ me, sellAs: newSellAs }: { me: Me; sellAs?: 'SINGLE' | 'SET' }) {
  const { id } = useParams();
  const detail = useQuery({
    queryKey: ['products', id],
    queryFn: () => api<ProductDetail>(`/products/${id}`),
    enabled: !!id,
  });
  if (id && !detail.data) {
    return (
      <section className="card">
        <LoadState query={detail} />
      </section>
    );
  }
  return (
    <ProductForm
      key={id ?? newSellAs}
      me={me}
      id={id ?? null}
      sellAs={detail.data?.sellAs ?? newSellAs ?? 'SINGLE'}
      initial={detail.data ? fromDetail(detail.data) : blankForm(newSellAs ?? 'SINGLE')}
      hasPhoto={!!detail.data?.hasPhoto}
    />
  );
}

function ProductForm({
  me,
  id,
  sellAs,
  initial,
  hasPhoto,
}: {
  me: Me;
  id: string | null;
  sellAs: 'SINGLE' | 'SET';
  initial: FormState;
  hasPhoto: boolean;
}) {
  const isSet = sellAs === 'SET';
  const seeCost = me.permissions.includes('SEE_COST_PROFIT');
  const [f, setF] = useState<FormState>(initial);
  // A message about the form as it was: it disappears as soon as anything is changed.
  const [problem, setProblem] = useState<{
    message: string;
    form: FormState;
    /** The field the message is about: red border, message under it, scrolled into view. */
    field?: string;
  } | null>(null);
  const error = problem && problem.form === f ? problem.message : null;
  const badField = problem && problem.form === f ? problem.field : undefined;
  const setError = (message: string | null, field?: string) =>
    setProblem(message ? { message, form: f, ...(field ? { field } : {}) } : null);
  /** Props for a field that can be named in an error. */
  const at = (key: string) => ({
    'data-field': key,
    ...(badField === key ? { 'aria-invalid': true as const } : {}),
  });
  const fieldError = (key: string) =>
    badField === key ? (
      <span className="field__error small block" role="alert">
        {error}
      </span>
    ) : null;
  useEffect(() => {
    if (!problem?.field) return;
    const el = document.querySelector<HTMLElement>(`[data-field="${CSS.escape(problem.field)}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el?.focus({ preventScroll: true });
  }, [problem]);
  const [saving, setSaving] = useState(false);
  const photo = useRef<HTMLInputElement>(null);
  const categories = useCategories();
  const suppliers = useSuppliers();
  const tax = useTaxCategories();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const update = (patch: Partial<FormState>) => setF((s) => ({ ...s, ...patch }));

  // GST until someone chooses otherwise.
  const taxCategoryId = f.taxCategoryId || tax.data?.find((t) => t.isTaxable)?.id || '';

  const category: Category | undefined = categories.data?.find((c) => c.id === f.categoryId);
  const activePieces = isSet ? f.pieces : f.pieces.slice(0, 1);
  /** Rows of the colour table: every colour × every piece that has a name (sets). */
  const rowPieces = isSet ? activePieces.filter((p) => p.name.trim() !== '') : activePieces;

  const setSku = (variantKey: string, pieceKey: string, patch: Partial<Sku>) =>
    setF((s) => ({
      ...s,
      skus: {
        ...s.skus,
        [skuKey(variantKey, pieceKey)]: {
          ...(s.skus[skuKey(variantKey, pieceKey)] ?? emptySku()),
          ...patch,
        },
      },
    }));

  const addVariant = () =>
    setF((s) => {
      const v = newKey('v');
      const skus = { ...s.skus };
      for (const p of isSet ? s.pieces : s.pieces.slice(0, 1)) {
        // A new finish starts empty except the defaults (single items) or the piece's price.
        skus[skuKey(v, p.key)] = emptySku(isSet ? p.price : topPrice, isSet ? p.cost : topCost);
      }
      return { ...s, variants: [...s.variants, { key: v, name: '', isActive: true }], skus };
    });

  const addPiece = () =>
    setF((s) => {
      const p = newKey('p');
      const skus = { ...s.skus };
      for (const v of s.variants) skus[skuKey(v.key, p)] = emptySku();
      return {
        ...s,
        pieces: [
          ...s.pieces,
          {
            key: p,
            name: '',
            width: '',
            depth: '',
            height: '',
            size: '',
            sellSeparately: true,
            price: '',
            cost: '',
          },
        ],
        setSizes: s.setSizes.map((size) => ({ ...size, qty: { ...size.qty, [p]: '1' } })),
        skus,
      };
    });

  const removeNewPiece = (key: string) =>
    setF((s) => ({
      ...s,
      pieces: s.pieces.filter((p) => p.key !== key),
      setSizes: s.setSizes.map((size) => ({
        ...size,
        qty: Object.fromEntries(Object.entries(size.qty).filter(([k]) => k !== key)),
      })),
      skus: Object.fromEntries(Object.entries(s.skus).filter(([k]) => !k.endsWith(`|${key}`))),
    }));

  const updatePiece = (key: string, patch: Partial<Piece>) =>
    setF((s) => {
      const pieces = s.pieces.map((p) => (p.key === key ? { ...p, ...patch } : p));
      // A piece's price and cost are the same for every colour.
      const skus = { ...s.skus };
      if (patch.price !== undefined || patch.cost !== undefined) {
        for (const v of s.variants) {
          const k = skuKey(v.key, key);
          skus[k] = {
            ...(skus[k] ?? emptySku()),
            ...(patch.price !== undefined ? { price: patch.price } : {}),
            ...(patch.cost !== undefined ? { cost: patch.cost } : {}),
          };
        }
      }
      return { ...s, pieces, skus };
    });

  /**
   * Single items: the price and cost at the top are only defaults for new finishes. A new finish
   * follows them until its own price / cost is typed; saved finishes never change with them.
   */
  const [topPrice, setTopPrice] = useState(
    () => initial.skus[Object.keys(initial.skus)[0] ?? '']?.price ?? '',
  );
  const [topCost, setTopCost] = useState(
    () => initial.skus[Object.keys(initial.skus)[0] ?? '']?.cost ?? '',
  );
  const fillDefaults = (patch: { price?: string; cost?: string }) =>
    setF((s) => ({
      ...s,
      skus: Object.fromEntries(
        Object.entries(s.skus).map(([k, sku]) => [
          k,
          sku.id
            ? sku
            : {
                ...sku,
                ...(patch.price !== undefined && !sku.priceTouched ? { price: patch.price } : {}),
                ...(patch.cost !== undefined && !sku.costTouched ? { cost: patch.cost } : {}),
              },
        ]),
      ),
    }));
  const removeNewVariant = (key: string) =>
    setF((s) => ({
      ...s,
      variants: s.variants.filter((v) => v.key !== key),
      skus: Object.fromEntries(Object.entries(s.skus).filter(([k]) => !k.startsWith(`${key}|`))),
    }));

  /**
   * The SKU of every row as it will be saved: typed codes as typed; new rows not typed by hand
   * follow the product, piece and finish names while they are typed (e.g. "grey" → SOF-GRY), kept
   * unique within the form. Empty while the finish has no name.
   */
  const codes = useMemo(() => {
    const out = new Map<string, string>();
    const taken = new Set<string>();
    const rows = f.variants.flatMap((v) => activePieces.map((p) => ({ v, p })));
    for (const { v, p } of rows) {
      const s = f.skus[skuKey(v.key, p.key)];
      if (s && (s.id || s.codeTouched)) taken.add(s.code.trim().toUpperCase());
    }
    for (const { v, p } of rows) {
      const k = skuKey(v.key, p.key);
      const s = f.skus[k];
      if (s && (s.id || s.codeTouched)) {
        out.set(k, s.code.trim().toUpperCase());
        continue;
      }
      if (!v.name.trim() || !f.name.trim()) {
        out.set(k, '');
        continue;
      }
      const code = suggestSkuCode(
        { product: f.name, piece: isSet ? p.name : null, variant: v.name },
        taken,
      );
      taken.add(code);
      out.set(k, code);
    }
    return out;
  }, [f, activePieces, isSet]);
  const duplicateCodes = useMemo(() => {
    const seen = new Map<string, number>();
    for (const c of codes.values()) if (c) seen.set(c, (seen.get(c) ?? 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([c]) => c));
  }, [codes]);
  const duplicateFinishes = useMemo(() => {
    const seen = new Map<string, number>();
    for (const v of f.variants) {
      const k = titleCase(v.name).toLowerCase();
      if (k) seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    return new Set([...seen].filter(([, n]) => n > 1).map(([c]) => c));
  }, [f.variants]);

  // ── Figures under the price (Owner only for cost and profit) ─────────
  const sizeFigures = (size: SetSize) => {
    const parts = f.pieces
      .filter((p) => whole(size.qty[p.key] ?? '0') > 0)
      .map((p) => ({
        individualPrice: isAmount(p.price) ? p.price : '0',
        cost: isAmount(p.cost) ? p.cost : '0',
        quantity: whole(size.qty[p.key] ?? '0'),
      }));
    if (!parts.length || !isAmount(size.price)) return null;
    const missingPrices = f.pieces
      .filter((p) => whole(size.qty[p.key] ?? '0') > 0)
      .some((p) => !isAmount(p.price) || money(p.price).isZero());
    return { ...setSummary({ setPrice: size.price, pieces: parts }), missingPrices };
  };
  const singleProfit =
    !isSet && isAmount(topPrice) && isAmount(topCost) && money(topPrice).greaterThan(0)
      ? {
          profit: money(topPrice).minus(topCost),
          pct: percent(money(topPrice).minus(topCost), topPrice),
        }
      : null;

  const payload = useMemo(() => {
    const pieces = activePieces.map((p) => ({
      ...(p.id ? { id: p.id } : {}),
      key: p.id ?? p.key,
      name: isSet ? p.name.trim() : f.name.trim() || 'Item',
      dimensions:
        category && !category.usesDimensions
          ? p.size.trim() || null
          : isInches(p.width) && isInches(p.depth) && isInches(p.height)
            ? formatDimensions({ width: p.width, depth: p.depth, height: p.height })
            : null,
      sellSeparately: p.sellSeparately,
    }));
    const pieceKeyOf = (p: Piece) => p.id ?? p.key;
    return {
      name: f.name.trim(),
      categoryId: f.categoryId,
      supplierId: f.supplierId && f.supplierId !== 'new' ? f.supplierId : null,
      newSupplierName: f.supplierId === 'new' ? f.newSupplierName.trim() || null : null,
      taxCategoryId,
      description: f.description.trim() || null,
      sellAs,
      attributes: Object.fromEntries(
        (category?.attributes ?? []).map((a) => {
          const v = f.attributes[a.name]?.trim() ?? '';
          return [a.name, v === '' ? null : a.type === 'NUMBER' ? Number(v) : v];
        }),
      ),
      allowPieceRemoval: isSet && f.allowPieceRemoval,
      pieceRemovalRule: f.pieceRemovalRule,
      isActive: f.isActive,
      pieces,
      variants: f.variants.map((v) => ({
        ...(v.id ? { id: v.id } : {}),
        key: v.id ?? v.key,
        name: titleCase(v.name),
        isActive: v.isActive,
      })),
      skus: f.variants.flatMap((v) =>
        activePieces.map((p) => {
          const s = f.skus[skuKey(v.key, p.key)] ?? emptySku();
          return {
            ...(s.id ? { id: s.id } : {}),
            variantKey: v.id ?? v.key,
            pieceKey: pieceKeyOf(p),
            // Not typed by hand: the API makes the same code (adding -2 if another product has it).
            code: s.id || s.codeTouched ? s.code.trim() : '',
            price: s.price.trim(),
            ...(seeCost ? { cost: s.cost.trim() || '0' } : {}),
            lowStockLevel: whole(s.lowStockLevel),
            restockLevel: whole(s.restockLevel),
            isActive: s.isActive && v.isActive,
            ...(s.id
              ? {}
              : {
                  openingShowroom: whole(s.openingShowroom),
                  openingWarehouse: whole(s.openingWarehouse),
                }),
          };
        }),
      ),
      setSizes: isSet
        ? f.setSizes.map((size) => ({
            ...(size.id ? { id: size.id } : {}),
            name: size.name.trim(),
            price: size.price.trim(),
            isActive: size.isActive,
            components: activePieces
              .filter((p) => whole(size.qty[p.key] ?? '0') > 0)
              .map((p) => ({ pieceKey: pieceKeyOf(p), quantity: whole(size.qty[p.key] ?? '0') })),
          }))
        : [],
    };
  }, [f, activePieces, category, isSet, seeCost, sellAs, taxCategoryId]);

  async function save() {
    setError(null);
    if (!payload.categoryId) return setError('Choose a category.', 'category');
    if (!payload.name) return setError('Write the product name.', 'name');
    const missing = (category?.attributes ?? []).find(
      (a) => a.isRequired && !(f.attributes[a.name] ?? '').trim(),
    );
    if (missing)
      return setError(`${missing.name} is required for ${category!.name}.`, `attr-${missing.name}`);
    if (isSet) {
      const unnamedPiece = activePieces.find((p) => !p.name.trim());
      if (unnamedPiece)
        return setError('Every piece needs a name.', `piece-name-${unnamedPiece.key}`);
    }
    if (!category || category.usesDimensions) {
      const halfSized = activePieces.find((p) => {
        const given = [p.width, p.depth, p.height].filter((x) => x.trim() !== '');
        return given.length > 0 && !(given.length === 3 && given.every(isInches));
      });
      if (halfSized)
        return setError(
          'Fill in width, depth and height in inches (e.g. 88, 35, 31), or leave all three empty.',
          `dims-${halfSized.key}`,
        );
    }
    if (isSet) {
      const noPrice = activePieces.find((p) => !isAmount(p.price));
      if (noPrice)
        return setError(
          'Every selling price must be an amount like 249.00.',
          `piece-price-${noPrice.key}`,
        );
      const noSetPrice = f.setSizes.find((size) => size.isActive && !isAmount(size.price));
      if (noSetPrice)
        return setError('Write the set price, like 3599.99.', `size-price-${noSetPrice.key}`);
    }
    const unnamed = f.variants.find((v) => !v.name.trim());
    if (unnamed)
      return setError(
        `This ${isSet ? 'colour' : 'finish'} has no name: type one, or remove the row.`,
        `finish-${unnamed.key}`,
      );
    if (duplicateFinishes.size) {
      const twin = f.variants.filter((v) =>
        duplicateFinishes.has(titleCase(v.name).toLowerCase()),
      )[1];
      return setError(
        `“${titleCase([...duplicateFinishes][0]!)}” is there twice: each ${isSet ? 'colour' : 'finish'} once.`,
        twin ? `finish-${twin.key}` : undefined,
      );
    }
    if (duplicateCodes.size) {
      const [k] = [...codes].filter(([, c]) => duplicateCodes.has(c))[1] ?? [];
      return setError(
        `SKU ${[...duplicateCodes][0]!} is used twice in this form.`,
        k ? `sku-${k}` : undefined,
      );
    }
    if (!isSet) {
      const v = f.variants.find((x) => !isAmount(f.skus[skuKey(x.key, MAIN)]?.price ?? ''));
      if (v)
        return setError(
          'Every selling price must be an amount like 249.00.',
          `price-${skuKey(v.key, MAIN)}`,
        );
    }
    setSaving(true);
    try {
      const saved = await api<{ id: string }>(id ? `/products/${id}` : '/products', {
        method: id ? 'PUT' : 'POST',
        body: payload,
      });
      const file = photo.current?.files?.[0];
      if (file) {
        const data = new FormData();
        data.append('photo', file);
        await api(`/products/${saved.id}/photo`, { method: 'POST', body: data });
      }
      await Promise.all(
        [...STOCK_LISTS, ['activity'], ['suppliers']].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
      void navigate('/inventory');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const pieceTotal = (key: 'price' | 'cost') =>
    f.pieces.reduce(
      (t, p) =>
        t.plus(isAmount(p[key]) ? money(p[key]).times(whole(f.setSizes[0]?.qty[p.key] ?? '0')) : 0),
      money('0'),
    );

  return (
    <div className="stack-lg">
      <p>
        <Link to="/inventory">← Inventory</Link>
      </p>
      <h2 className="subhead">
        {id ? `Edit ${initial.name}` : isSet ? 'Add product — set' : 'Add product — single item'}
      </h2>

      <section className="card stack" aria-label="Product details">
        <h2 className="card__title">Product details</h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="p-category">Category</label>
            <select
              id="p-category"
              className="input"
              {...at('category')}
              value={f.categoryId}
              onChange={(e) => update({ categoryId: e.target.value })}
            >
              <option value="">Choose…</option>
              {categories.data
                ?.filter((c) => c.isActive || c.id === f.categoryId)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            {fieldError('category')}
            {!f.categoryId && (
              <span className="muted small">Choose it first: it decides the fields below.</span>
            )}
          </div>
          <div className="field">
            <label htmlFor="p-name">Product name</label>
            <input
              id="p-name"
              className="input"
              {...at('name')}
              value={f.name}
              onChange={(e) => update({ name: e.target.value })}
            />
            {fieldError('name')}
          </div>
          <div className="field">
            <label htmlFor="p-supplier">Supplier</label>
            <select
              id="p-supplier"
              className="input"
              value={f.supplierId}
              onChange={(e) => update({ supplierId: e.target.value })}
            >
              <option value="">—</option>
              {suppliers.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
              <option value="new">New supplier…</option>
            </select>
            {f.supplierId === 'new' && (
              <input
                aria-label="New supplier name"
                className="input"
                placeholder="Supplier name"
                value={f.newSupplierName}
                onChange={(e) => update({ newSupplierName: e.target.value })}
              />
            )}
          </div>
          <div className="field">
            <label htmlFor="p-tax">Tax</label>
            <select
              id="p-tax"
              className="input"
              value={taxCategoryId}
              onChange={(e) => update({ taxCategoryId: e.target.value })}
            >
              {tax.data?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.isTaxable ? 'GST 5%' : t.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field form-grid__full">
            <label htmlFor="p-description">Description</label>
            <textarea
              id="p-description"
              className="input textarea"
              rows={2}
              value={f.description}
              onChange={(e) => update({ description: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="p-photo">
              {hasPhoto ? 'Replace main photo (PNG or JPG)' : 'Upload main photo (PNG or JPG)'}
            </label>
            {hasPhoto && id && (
              <img className="logo-preview" src={`/api/products/${id}/photo`} alt="Product" />
            )}
            <input
              id="p-photo"
              ref={photo}
              type="file"
              accept=".png,.jpg,.jpeg,image/png,image/jpeg"
            />
          </div>
          {!isSet && (
            <>
              {seeCost && (
                <div className="field">
                  <label htmlFor="p-cost">Purchase cost — default for new finishes</label>
                  <input
                    id="p-cost"
                    className="input"
                    inputMode="decimal"
                    value={topCost}
                    onChange={(e) => {
                      setTopCost(amt(e.target.value));
                      fillDefaults({ cost: amt(e.target.value) });
                    }}
                  />
                </div>
              )}
              <div className="field">
                <label htmlFor="p-price">
                  Selling price (before GST) — default for new finishes
                </label>
                <input
                  id="p-price"
                  className="input"
                  inputMode="decimal"
                  value={topPrice}
                  onChange={(e) => {
                    setTopPrice(amt(e.target.value));
                    fillDefaults({ price: amt(e.target.value) });
                  }}
                />
              </div>
              <div className="field form-grid__full" {...at(`dims-${f.pieces[0]!.key}`)}>
                <PieceSizeFields
                  piece={f.pieces[0]!}
                  category={category}
                  onChange={(patch) => updatePiece(f.pieces[0]!.key, patch)}
                />
                {fieldError(`dims-${f.pieces[0]!.key}`)}
              </div>
              {seeCost && singleProfit && (
                <p className="muted" data-testid="profit">
                  Profit per item {formatMoney(singleProfit.profit)} ({singleProfit.pct}
                  %) · Owner only
                </p>
              )}
            </>
          )}
        </div>
      </section>

      {category && category.attributes.length > 0 && (
        <section className="card stack" aria-label={`${category.name} details`}>
          <h2 className="card__title">{category.name} details</h2>
          <div className="form-grid">
            {category.attributes.map((a) => (
              <div className="field" key={a.id}>
                <label htmlFor={`attr-${a.id}`}>
                  {a.name}
                  {a.isRequired && (
                    <span className="field__error" title="Required">
                      {' '}
                      *
                    </span>
                  )}
                </label>
                {a.type === 'SELECT' ? (
                  <select
                    id={`attr-${a.id}`}
                    className="input"
                    {...at(`attr-${a.name}`)}
                    value={f.attributes[a.name] ?? ''}
                    onChange={(e) =>
                      update({ attributes: { ...f.attributes, [a.name]: e.target.value } })
                    }
                  >
                    <option value="">—</option>
                    {a.options.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={`attr-${a.id}`}
                    className="input"
                    {...at(`attr-${a.name}`)}
                    inputMode={a.type === 'NUMBER' ? 'decimal' : undefined}
                    value={f.attributes[a.name] ?? ''}
                    onChange={(e) =>
                      update({
                        attributes: {
                          ...f.attributes,
                          [a.name]: a.type === 'NUMBER' ? amt(e.target.value) : e.target.value,
                        },
                      })
                    }
                  />
                )}
                {fieldError(`attr-${a.name}`)}
              </div>
            ))}
          </div>
          <p className="muted small">
            These fields change with the category (Settings → Categories). * = required.
          </p>
        </section>
      )}

      {isSet && (
        <section className="card stack" aria-label="Set contents & individual pricing">
          <h2 className="card__title">Set contents &amp; individual pricing</h2>
          <div className="table-scroll">
            <table className="table form-table" aria-label="Set contents">
              <thead>
                <tr>
                  <th>Piece</th>
                  <th className="num">Qty in set</th>
                  {seeCost && <th className="num">Purchase cost</th>}
                  <th className="num">Individual price</th>
                  <th>Sell separately</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {f.pieces.map((p, i) => (
                  <tr key={p.key}>
                    <td>
                      <input
                        aria-label={`Piece ${i + 1} name`}
                        className="input"
                        {...at(`piece-name-${p.key}`)}
                        value={p.name}
                        onChange={(e) => updatePiece(p.key, { name: e.target.value })}
                      />
                      {fieldError(`piece-name-${p.key}`)}
                      <div className="piece-details" {...at(`dims-${p.key}`)}>
                        <span className="muted small">Details:</span>
                        <PieceSizeFields
                          compact
                          label={`Piece ${i + 1} `}
                          piece={p}
                          category={category}
                          onChange={(patch) => updatePiece(p.key, patch)}
                        />
                      </div>
                      {fieldError(`dims-${p.key}`)}
                    </td>
                    <td className="num">
                      <input
                        aria-label={`Piece ${i + 1} qty in set`}
                        className="input qty-input"
                        inputMode="numeric"
                        value={f.setSizes[0]?.qty[p.key] ?? '1'}
                        onChange={(e) =>
                          update({
                            setSizes: f.setSizes.map((size, k) =>
                              k === 0
                                ? { ...size, qty: { ...size.qty, [p.key]: int(e.target.value) } }
                                : size,
                            ),
                          })
                        }
                      />
                    </td>
                    {seeCost && (
                      <td className="num">
                        <input
                          aria-label={`Piece ${i + 1} purchase cost`}
                          className="input"
                          inputMode="decimal"
                          value={p.cost}
                          onChange={(e) => updatePiece(p.key, { cost: amt(e.target.value) })}
                        />
                      </td>
                    )}
                    <td className="num">
                      <input
                        aria-label={`Piece ${i + 1} individual price`}
                        className="input"
                        inputMode="decimal"
                        {...at(`piece-price-${p.key}`)}
                        value={p.price}
                        onChange={(e) => updatePiece(p.key, { price: amt(e.target.value) })}
                      />
                      {fieldError(`piece-price-${p.key}`)}
                    </td>
                    <td>
                      <label className="switch">
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label={`Sell piece ${i + 1} separately`}
                          checked={p.sellSeparately}
                          onChange={(e) => updatePiece(p.key, { sellSeparately: e.target.checked })}
                        />
                        <span className="switch__track" aria-hidden="true" />
                      </label>
                    </td>
                    <td>
                      {!p.id && f.pieces.length > 1 && (
                        <button
                          type="button"
                          className="btn btn--small btn--danger"
                          onClick={() => removeNewPiece(p.key)}
                        >
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="total-row">
                  <td colSpan={2} className="strong">
                    Total ({f.setSizes[0]?.name || 'first set size'})
                  </td>
                  {seeCost && <td className="num strong">{formatMoney(pieceTotal('cost'))}</td>}
                  <td className="num strong">{formatMoney(pieceTotal('price'))}</td>
                  <td colSpan={2} />
                </tr>
              </tbody>
            </table>
          </div>
          <div>
            <button type="button" className="btn btn--small" onClick={addPiece}>
              Add piece
            </button>
          </div>

          <h3 className="subhead">Set sizes and prices</h3>
          <div className="table-scroll">
            <table className="table form-table" aria-label="Set sizes">
              <thead>
                <tr>
                  <th>Set size</th>
                  {f.pieces.map((p) => (
                    <th key={p.key} className="num">
                      {p.name || `Piece ${f.pieces.indexOf(p) + 1}`} (qty)
                    </th>
                  ))}
                  <th className="num">Set price (before GST)</th>
                  <th>Customer saves</th>
                </tr>
              </thead>
              <tbody>
                {f.setSizes.map((size, i) => {
                  const fig = sizeFigures(size);
                  const set = (patch: Partial<SetSize>) =>
                    update({
                      setSizes: f.setSizes.map((s) =>
                        s.key === size.key ? { ...s, ...patch } : s,
                      ),
                    });
                  return (
                    <tr key={size.key}>
                      <td>
                        <input
                          aria-label={`Set size ${i + 1} name`}
                          className="input"
                          value={size.name}
                          onChange={(e) => set({ name: e.target.value })}
                        />
                        <label className="checkbox small">
                          <input
                            type="checkbox"
                            checked={size.isActive}
                            onChange={(e) => set({ isActive: e.target.checked })}
                          />{' '}
                          Active
                        </label>
                      </td>
                      {f.pieces.map((p) => (
                        <td key={p.key} className="num">
                          <input
                            aria-label={`${size.name || 'Set size'}: how many ${p.name || 'pieces'}`}
                            className="input qty-input"
                            type="number"
                            min={0}
                            step={1}
                            value={size.qty[p.key] ?? '1'}
                            onChange={(e) =>
                              set({ qty: { ...size.qty, [p.key]: int(e.target.value) } })
                            }
                          />
                        </td>
                      ))}
                      <td className="num">
                        <input
                          aria-label={`Set size ${i + 1} price`}
                          className="input"
                          inputMode="decimal"
                          {...at(`size-price-${size.key}`)}
                          value={size.price}
                          onChange={(e) => set({ price: amt(e.target.value) })}
                        />
                        {fieldError(`size-price-${size.key}`)}
                      </td>
                      <td className="small">
                        {fig && (
                          <>
                            {seeCost && (
                              <span data-testid="set-figures">
                                Set cost {formatMoney(fig.cost)} · Profit {formatMoney(fig.profit)}
                                {money(size.price).greaterThan(0)
                                  ? ` (${percent(fig.profit, size.price)}%)`
                                  : ''}{' '}
                                · Owner only
                                <br />
                              </span>
                            )}
                            {fig.missingPrices ? (
                              <span className="muted">
                                Enter individual prices to see the saving
                              </span>
                            ) : fig.savings.isNegative() ? (
                              <span className="field__error" role="status">
                                Set price is higher than buying pieces separately
                              </span>
                            ) : (
                              <>
                                Customer saves {formatMoney(fig.savings)}
                                {fig.individualTotal.greaterThan(0)
                                  ? ` (${percent(fig.savings, fig.individualTotal)}%)`
                                  : ''}{' '}
                                vs individual prices
                              </>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div>
            <button
              type="button"
              className="btn btn--small"
              onClick={() =>
                update({
                  setSizes: [
                    ...f.setSizes,
                    {
                      key: newKey('s'),
                      name: '',
                      price: '',
                      isActive: true,
                      qty: Object.fromEntries(f.pieces.map((p) => [p.key, '1'])),
                    },
                  ],
                })
              }
            >
              Add another set size
            </button>
          </div>

          <h3 className="subhead">If the customer removes a piece from the set</h3>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={f.allowPieceRemoval}
              onChange={(e) =>
                update({
                  allowPieceRemoval: e.target.checked,
                  // Turning it on starts from the usual rule.
                  ...(e.target.checked ? { pieceRemovalRule: 'KEEP_SET_DISCOUNT' as const } : {}),
                })
              }
            />
            Allow staff to remove pieces from this set at the POS
          </label>
          <label className="checkbox">
            <input
              type="radio"
              name="rule"
              disabled={!f.allowPieceRemoval}
              checked={f.pieceRemovalRule === 'KEEP_SET_DISCOUNT'}
              onChange={() => update({ pieceRemovalRule: 'KEEP_SET_DISCOUNT' })}
            />
            Keep the set discount on the pieces they take
          </label>
          <label className="checkbox">
            <input
              type="radio"
              name="rule"
              disabled={!f.allowPieceRemoval}
              checked={f.pieceRemovalRule === 'INDIVIDUAL_PRICES'}
              onChange={() => update({ pieceRemovalRule: 'INDIVIDUAL_PRICES' })}
            />
            Charge individual prices for the pieces they take
          </label>
        </section>
      )}

      <section
        className="card stack"
        aria-label={isSet ? 'Colour variants & stock' : 'Finish variants & stock'}
      >
        <h2 className="card__title">
          {isSet ? 'Colour variants & stock' : 'Finish variants & stock'}
        </h2>
        {isSet && (
          <p className="muted small">
            Each colour × piece has its own SKU. Stock is kept per piece.
          </p>
        )}
        <div className="table-scroll">
          <table
            className="table form-table"
            aria-label={isSet ? 'Colours and pieces' : 'Finishes'}
          >
            <thead>
              <tr>
                <th>{isSet ? 'Colour' : 'Finish'}</th>
                {isSet && <th>Piece</th>}
                <th>SKU</th>
                {!isSet && seeCost && <th className="num">Cost</th>}
                {!isSet && <th className="num">Price</th>}
                <th className="num">Showroom</th>
                <th className="num">Warehouse</th>
                {isSet && <th className="num">Sets available</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {isSet && rowPieces.length === 0 && (
                <tr>
                  <td colSpan={10} className="muted">
                    Add the pieces above first: each colour then gets one row per piece.
                  </td>
                </tr>
              )}
              {f.variants.map((v, vi) =>
                rowPieces.map((p, pi) => {
                  const s = f.skus[skuKey(v.key, p.key)] ?? emptySku();
                  const label = `${v.name || `Colour ${vi + 1}`}${isSet ? ` ${p.name || `piece ${pi + 1}`}` : ''}`;
                  const setsAvailable =
                    isSet && pi === 0 && f.setSizes[0]
                      ? (() => {
                          const size = f.setSizes[0];
                          const parts = activePieces
                            .filter((x) => whole(size.qty[x.key] ?? '0') > 0)
                            .map((x) => {
                              const k = f.skus[skuKey(v.key, x.key)];
                              const available = k?.stock
                                ? k.stock.available
                                : whole(k?.openingShowroom ?? '0') +
                                  whole(k?.openingWarehouse ?? '0');
                              return { available, quantity: whole(size.qty[x.key] ?? '0') };
                            });
                          return parts.length ? setAvailableQuantity(parts) : 0;
                        })()
                      : null;
                  return (
                    <tr key={`${v.key}|${p.key}`}>
                      <td>
                        {pi === 0 && (
                          <>
                            <input
                              aria-label={`${isSet ? 'Colour' : 'Finish'} ${vi + 1}`}
                              className="input"
                              {...at(`finish-${v.key}`)}
                              value={v.name}
                              aria-invalid={
                                duplicateFinishes.has(titleCase(v.name).toLowerCase()) ||
                                badField === `finish-${v.key}` ||
                                undefined
                              }
                              onChange={(e) =>
                                update({
                                  variants: f.variants.map((x) =>
                                    x.key === v.key ? { ...x, name: e.target.value } : x,
                                  ),
                                })
                              }
                              onBlur={() =>
                                update({
                                  variants: f.variants.map((x) =>
                                    x.key === v.key ? { ...x, name: titleCase(x.name) } : x,
                                  ),
                                })
                              }
                            />
                            {duplicateFinishes.has(titleCase(v.name).toLowerCase()) &&
                              badField !== `finish-${v.key}` && (
                                <span className="field__error small block">
                                  Already in the list
                                </span>
                              )}
                            {fieldError(`finish-${v.key}`)}
                            <label className="checkbox small">
                              <input
                                type="checkbox"
                                checked={v.isActive}
                                onChange={(e) =>
                                  update({
                                    variants: f.variants.map((x) =>
                                      x.key === v.key ? { ...x, isActive: e.target.checked } : x,
                                    ),
                                  })
                                }
                              />
                              Active
                            </label>
                            {!v.id && f.variants.length > 1 && (
                              <button
                                type="button"
                                className="btn btn--small btn--danger"
                                onClick={() => removeNewVariant(v.key)}
                              >
                                Remove
                              </button>
                            )}
                          </>
                        )}
                      </td>
                      {isSet && <td className="strong">{p.name}</td>}
                      <td>
                        <input
                          aria-label={`SKU ${label}`}
                          className="input sku-input"
                          {...at(`sku-${skuKey(v.key, p.key)}`)}
                          placeholder="Auto"
                          value={codes.get(skuKey(v.key, p.key)) ?? ''}
                          readOnly={!!s.id}
                          aria-invalid={
                            duplicateCodes.has(codes.get(skuKey(v.key, p.key)) ?? '') ||
                            badField === `sku-${skuKey(v.key, p.key)}` ||
                            undefined
                          }
                          onChange={(e) =>
                            setSku(v.key, p.key, {
                              code: e.target.value.toUpperCase(),
                              codeTouched: true,
                            })
                          }
                        />
                        {duplicateCodes.has(codes.get(skuKey(v.key, p.key)) ?? '') && (
                          <span className="field__error small block">Used twice</span>
                        )}
                      </td>
                      {!isSet && seeCost && (
                        <td className="num">
                          <input
                            aria-label={`Cost ${label}`}
                            className="input"
                            inputMode="decimal"
                            value={s.cost}
                            onChange={(e) =>
                              setSku(v.key, p.key, { cost: amt(e.target.value), costTouched: true })
                            }
                          />
                        </td>
                      )}
                      {!isSet && (
                        <td className="num">
                          <input
                            aria-label={`Price ${label}`}
                            className="input"
                            inputMode="decimal"
                            {...at(`price-${skuKey(v.key, p.key)}`)}
                            value={s.price}
                            onChange={(e) =>
                              setSku(v.key, p.key, {
                                price: amt(e.target.value),
                                priceTouched: true,
                              })
                            }
                          />
                          {fieldError(`price-${skuKey(v.key, p.key)}`)}
                        </td>
                      )}
                      {s.id && s.stock ? (
                        <>
                          <td className="num">{s.stock.showroom}</td>
                          <td className="num">{s.stock.warehouse}</td>
                        </>
                      ) : (
                        <>
                          <td className="num">
                            <input
                              aria-label={`Opening stock Showroom ${label}`}
                              className="input"
                              inputMode="numeric"
                              value={s.openingShowroom}
                              onChange={(e) =>
                                setSku(v.key, p.key, { openingShowroom: int(e.target.value) })
                              }
                            />
                          </td>
                          <td className="num">
                            <input
                              aria-label={`Opening stock Warehouse ${label}`}
                              className="input"
                              inputMode="numeric"
                              value={s.openingWarehouse}
                              onChange={(e) =>
                                setSku(v.key, p.key, { openingWarehouse: int(e.target.value) })
                              }
                            />
                          </td>
                        </>
                      )}
                      {isSet && (
                        <td className="num">
                          {setsAvailable === null ? '' : `${setsAvailable} sets`}
                        </td>
                      )}
                      <td>
                        {s.id && (
                          <span className="nowrap small">
                            <Link to={`/inventory/adjust?sku=${s.id}`}>Adjust / transfer</Link>
                            {' · '}
                            <Link to={`/inventory/skus/${s.id}`}>History</Link>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>
        </div>
        <div>
          <button type="button" className="btn btn--small" onClick={addVariant}>
            {isSet ? 'Add colour' : 'Add finish / colour'}
          </button>
        </div>
        <details className="stock-alerts">
          <summary>Stock alerts (optional)</summary>
          <p className="muted small">
            Low-stock alert: warn when this many or fewer are left. Re-stock to: the Re-stock list
            suggests ordering up to this many. Normally 1 and 3.
          </p>
          <table className="table form-table" aria-label="Stock alerts">
            <thead>
              <tr>
                <th>{isSet ? 'Colour · piece' : 'Finish'}</th>
                <th className="num">Low-stock alert</th>
                <th className="num">Re-stock to</th>
              </tr>
            </thead>
            <tbody>
              {f.variants.flatMap((v, vi) =>
                rowPieces.map((p, pi) => {
                  const s = f.skus[skuKey(v.key, p.key)] ?? emptySku();
                  const label = `${v.name || `Colour ${vi + 1}`}${isSet ? ` ${p.name || `piece ${pi + 1}`}` : ''}`;
                  const wrong = restockLevelProblem(whole(s.lowStockLevel), whole(s.restockLevel));
                  return (
                    <tr key={`${v.key}|${p.key}`}>
                      <td>{label}</td>
                      <td className="num">
                        <input
                          aria-label={`Low-stock alert ${label}`}
                          className="input qty-input"
                          inputMode="numeric"
                          value={s.lowStockLevel}
                          onChange={(e) =>
                            setSku(v.key, p.key, { lowStockLevel: int(e.target.value) })
                          }
                        />
                      </td>
                      <td className="num">
                        <input
                          aria-label={`Re-stock to ${label}`}
                          className="input qty-input"
                          inputMode="numeric"
                          placeholder="—"
                          value={s.restockLevel}
                          aria-invalid={wrong ? true : undefined}
                          onChange={(e) =>
                            setSku(v.key, p.key, { restockLevel: int(e.target.value) })
                          }
                        />
                        {wrong && (
                          <span className="field__error small block">
                            More than the alert, or empty
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>
        </details>
        <p className="muted small">
          {id
            ? 'Stock of saved SKUs is shown, not typed: change it with “Adjust / transfer” (reason, PIN, history). A new colour gets its opening stock here.'
            : 'Showroom and Warehouse here are the opening stock.'}
          {isSet
            ? ' A set is available only when every piece is in stock — so selling one piece separately never breaks the count.'
            : ''}
        </p>
      </section>

      <section className="card row">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={f.isActive}
            onChange={(e) => update({ isActive: e.target.checked })}
          />
          Active (shown in POS)
        </label>
        <span style={{ flex: 1 }} />
        {error && (
          <p className="alert alert--danger" role="alert">
            {error}
          </p>
        )}
        <Link className="btn" to="/inventory">
          Cancel
        </Link>
        <button
          type="button"
          className="btn btn--primary"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save product'}
        </button>
      </section>
    </div>
  );
}

/**
 * A piece's size: width, depth and height in inches (three labelled number fields on one line,
 * saved as "W × D × H in"), or — for a category that uses sizes, like Beds — a size pick-list.
 */
function PieceSizeFields({
  piece,
  category,
  onChange,
  label = '',
  compact = false,
}: {
  piece: Piece;
  category: Category | undefined;
  onChange: (patch: Partial<Piece>) => void;
  label?: string;
  compact?: boolean;
}) {
  if (category && !category.usesDimensions) {
    return (
      <div className={compact ? 'dims dims--compact' : 'field'}>
        {!compact && <label htmlFor={`size-${piece.key}`}>Size</label>}
        <select
          id={`size-${piece.key}`}
          aria-label={compact ? `${label}size` : undefined}
          className={compact ? 'input input--small' : 'input'}
          value={piece.size}
          onChange={(e) => onChange({ size: e.target.value })}
        >
          <option value="">Choose size…</option>
          {category.sizeOptions.map((o) => (
            <option key={o}>{o}</option>
          ))}
          {piece.size && !category.sizeOptions.includes(piece.size) && (
            <option>{piece.size}</option>
          )}
        </select>
      </div>
    );
  }
  const field = (key: 'width' | 'depth' | 'height', name: string) => (
    <label className="dims__field">
      <span className={compact ? 'muted small' : 'label'}>
        {compact ? name[0] : `${name} (in)`}
      </span>
      <input
        aria-label={`${label}${compact ? name.toLowerCase() : name} (in)`}
        className={compact ? 'input input--small dim-input' : 'input'}
        inputMode="decimal"
        value={piece[key]}
        onChange={(e) => onChange({ [key]: amt(e.target.value) })}
      />
    </label>
  );
  return (
    <div className={compact ? 'dims dims--compact' : 'dims'}>
      {!compact && <span className="label dims__title">Dimensions (inches)</span>}
      {field('width', 'Width')}
      {field('depth', 'Depth')}
      {field('height', 'Height')}
      {compact && <span className="muted small">in</span>}
    </div>
  );
}
