import {
  formatDimensions,
  formatMoney,
  isInches,
  money,
  parseDimensions,
  restockLevelProblem,
  setPrice,
  setSummary,
  suggestSkuCode,
  titleCase,
} from '@hcf/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import type { Me } from '../api/session';
import { photoTypeProblem } from '../photo';
import { LoadState } from '../settings/common';
import { STOCK_LISTS, useCategories, useSuppliers, useTaxCategories, type Category } from './api';
import { NewCategoryDialog } from './NewCategoryDialog';
import { pageAfterSave, photoNotSavedMessage, saveProduct } from './productSave';
import './set-form.css';

/** The category list's last choice: opens the "Add new category" dialog. */
const NEW_CATEGORY = '__new_category__';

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
  setSizes?: {
    id: string;
    name: string;
    price: string;
    isActive: boolean;
    components: { pieceKey: string; quantity: number }[];
  }[];
}

interface SetDetail {
  id: string;
  name: string;
  categoryId: string;
  taxCategoryId: string;
  description: string | null;
  attributes: Record<string, string | number>;
  allowPieceRemoval: boolean;
  pieceRemovalRule: FormState['pieceRemovalRule'];
  isActive: boolean;
  hasPhoto: boolean;
  setDiscount: { type: 'PERCENT' | 'AMOUNT'; value: string } | null;
  items: {
    id: string;
    itemId: string;
    name: string;
    quantity: number;
    colours: {
      skuId: string;
      variant: string;
      code: string;
      price: string;
      cost?: string;
      available: number;
    }[];
  }[];
  versions: {
    id: string;
    name: string;
    isActive: boolean;
    skus: Record<string, string>;
    setPrice: string;
    available: number;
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
    // Single products have no set sizes (the API no longer sends them, sets are built from items).
    setSizes: (d.setSizes ?? []).map((s) => ({
      id: s.id,
      key: s.id,
      name: s.name,
      price: s.price,
      isActive: s.isActive,
      qty: Object.fromEntries(s.components.map((c) => [c.pieceKey, String(c.quantity)])),
    })),
  };
}

function fromSetDetail(d: SetDetail): FormState {
  const variants: Variant[] = d.versions.map((v) => ({
    id: v.id,
    key: v.id,
    name: v.name,
    isActive: v.isActive,
  }));
  const pieces: Piece[] = d.items.map((item) => {
    const firstColour = item.colours[0];
    return {
      id: item.itemId,
      key: item.itemId,
      name: item.name,
      width: '',
      depth: '',
      height: '',
      size: '',
      sellSeparately: true,
      price: firstColour?.price ?? '',
      cost: firstColour?.cost ?? '',
    };
  });
  const skus: Record<string, Sku> = {};
  for (const version of d.versions) {
    for (const item of d.items) {
      const skuId = version.skus[item.itemId];
      const colour = item.colours.find((candidate) => candidate.skuId === skuId);
      if (!colour) continue;
      skus[skuKey(version.id, item.itemId)] = {
        id: colour.skuId,
        code: colour.code,
        price: colour.price,
        cost: colour.cost ?? '',
        lowStockLevel: '1',
        restockLevel: '',
        isActive: version.isActive,
        openingShowroom: '0',
        openingWarehouse: '0',
        stock: { showroom: 0, warehouse: 0, available: colour.available },
      };
    }
  }
  return {
    name: d.name,
    categoryId: d.categoryId,
    supplierId: '',
    newSupplierName: '',
    taxCategoryId: d.taxCategoryId,
    description: d.description ?? '',
    isActive: d.isActive,
    attributes: Object.fromEntries(Object.entries(d.attributes).map(([k, v]) => [k, String(v)])),
    allowPieceRemoval: d.allowPieceRemoval,
    pieceRemovalRule: d.pieceRemovalRule,
    pieces,
    variants,
    skus,
    setSizes: d.versions.map((v) => ({
      id: v.id,
      key: v.id,
      name: v.name,
      price: v.setPrice,
      isActive: v.isActive,
      qty: Object.fromEntries(d.items.map((item) => [item.itemId, String(item.quantity)])),
    })),
  };
}

/** Add / edit product (ProductEdit, AddProductSet and AddProductDining mock-ups). */
export function ProductFormPage({ me, sellAs: newSellAs }: { me: Me; sellAs?: 'SINGLE' | 'SET' }) {
  const { id } = useParams();
  const setRoute = !!id && newSellAs === 'SET';
  const productDetail = useQuery({
    queryKey: ['products', id],
    queryFn: () => api<ProductDetail>(`/products/${id}`),
    enabled: !!id && !setRoute,
  });
  const setDetail = useQuery({
    queryKey: ['sets', id],
    queryFn: () => api<SetDetail>(`/sets/${id}`),
    enabled: setRoute,
  });
  const detail = setRoute ? setDetail : productDetail;
  if (id && !detail.data) {
    return (
      <section className="card">
        <LoadState query={detail} />
      </section>
    );
  }
  const set = setRoute ? setDetail.data : null;
  const product = setRoute ? null : productDetail.data;
  return (
    <ProductForm
      key={id ?? newSellAs}
      me={me}
      id={id ?? null}
      sellAs={set ? 'SET' : (product?.sellAs ?? newSellAs ?? 'SINGLE')}
      initial={
        set ? fromSetDetail(set) : product ? fromDetail(product) : blankForm(newSellAs ?? 'SINGLE')
      }
      hasPhoto={!!(set?.hasPhoto ?? product?.hasPhoto)}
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
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  /** Set when the product was saved but its photo was not (see productSave.ts). */
  const photoProblemOnArrival =
    (useLocation().state as { photoProblem?: string } | null)?.photoProblem ?? null;
  /** Sets: the table of other sizes (4 chairs / 6 chairs) is shown only when it is used. */
  const [showCodes, setShowCodes] = useState(false);
  const categories = useCategories();
  const [addingCategory, setAddingCategory] = useState(false);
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
      .filter((p) => whole(size.qty[p.key] ?? '1') > 0)
      .map((p) => ({
        individualPrice: isAmount(p.price) ? p.price : '0',
        cost: isAmount(p.cost) ? p.cost : '0',
        quantity: whole(size.qty[p.key] ?? '1'),
      }));
    if (!parts.length || !isAmount(size.price)) return null;
    const missingPrices = f.pieces
      .filter((p) => whole(size.qty[p.key] ?? '1') > 0)
      .some((p) => !isAmount(p.price) || money(p.price).isZero());
    return { ...setSummary({ setPrice: size.price, pieces: parts }), missingPrices };
  };
  /** "without the Chair they pay $…" from the numbers typed (null when they are not there yet). */
  const leftOutExample = (rule: FormState['pieceRemovalRule']) => {
    const full = f.setSizes[0];
    if (!full || !isAmount(full.price)) return null;
    const inFirst = (p: Piece) => whole(full.qty[p.key] ?? '1');
    const inSet = activePieces.filter((p) => inFirst(p) > 0);
    const left = [...inSet].reverse().find((p) => p.name.trim());
    if (!left || inSet.some((p) => !isAmount(p.price))) return null;
    try {
      const price = setPrice({
        setPrice: full.price,
        rule,
        pieces: inSet.map((p) => ({
          individualPrice: p.price,
          quantity: inFirst(p),
          takenQuantity: inFirst(p) - (p.key === left.key ? 1 : 0),
        })),
      });
      const name = left.name.trim();
      return `without ${inFirst(left) > 1 ? `one ${name}` : `the ${name}`} they pay ${formatMoney(price)}`;
    } catch {
      return null;
    }
  };
  const keepExample = leftOutExample('KEEP_SET_DISCOUNT');
  const ownExample = leftOutExample('INDIVIDUAL_PRICES');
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
              .filter((p) => whole(size.qty[p.key] ?? '1') > 0)
              .map((p) => ({ pieceKey: pieceKeyOf(p), quantity: whole(size.qty[p.key] ?? '1') })),
          }))
        : [],
    };
  }, [f, activePieces, category, isSet, seeCost, sellAs, taxCategoryId]);

  async function save() {
    setError(null);
    const photoWrong = photoFile ? photoTypeProblem(photoFile) : null;
    if (photoWrong) return setError(photoWrong, 'photo');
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
      const noSetPrice = f.setSizes.slice(0, 1).find((size) => !isAmount(size.price));
      if (noSetPrice) {
        return setError('Write the set price, like 3599.99.', `size-price-${noSetPrice.key}`);
      }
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
      const result = await saveProduct(id, payload, photoFile);
      await Promise.all(
        [...STOCK_LISTS, ['activity'], ['suppliers'], ['products', result.id]].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
      const next = pageAfterSave(result);
      if (next.photoProblem) {
        // The product is saved: from now on Save updates it (edit page), never adds a second one.
        setPhotoFile(null);
        if (photo.current) photo.current.value = '';
        void navigate(next.path, { replace: true, state: { photoProblem: next.photoProblem } });
      } else void navigate(next.path);
    } catch (e) {
      setError(e instanceof Error ? e.message : errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  // ── Shared fields ─────────────────────────────────────────────────────
  const categoryField = (
    <div className="field">
      <label htmlFor="p-category">Category</label>
      <select
        id="p-category"
        className="input"
        {...at('category')}
        value={f.categoryId}
        onChange={(e) =>
          e.target.value === NEW_CATEGORY
            ? setAddingCategory(true)
            : update({ categoryId: e.target.value })
        }
      >
        <option value="">Choose…</option>
        {categories.data
          ?.filter((c) => c.isActive || c.id === f.categoryId)
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        <option value={NEW_CATEGORY}>+ Add new category</option>
      </select>
      {fieldError('category')}
      {addingCategory && (
        <NewCategoryDialog
          onClose={() => setAddingCategory(false)}
          onAdded={(id) => {
            setAddingCategory(false);
            update({ categoryId: id });
          }}
        />
      )}
      {!f.categoryId && (
        <span className="muted small">Choose it first: it decides the fields below.</span>
      )}
    </div>
  );
  const nameField = (
    <div className="field">
      <label htmlFor="p-name">Product name</label>
      <input
        id="p-name"
        className="input"
        {...at('name')}
        placeholder={isSet ? 'e.g. Milano Living Room Set' : undefined}
        value={f.name}
        onChange={(e) => update({ name: e.target.value })}
      />
      {fieldError('name')}
    </div>
  );
  const supplierField = (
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
  );
  const descriptionField = (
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
  );
  const photoField = (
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
        {...at('photo')}
        onChange={(e) => {
          const file = e.target.files?.[0] ?? null;
          setPhotoFile(file);
          const wrong = file ? photoTypeProblem(file) : null;
          setProblem(wrong ? { message: wrong, form: f, field: 'photo' } : null);
        }}
      />
      <span className="muted small">Phone photos are made smaller automatically.</span>
      {fieldError('photo')}
    </div>
  );
  const attributeFields = category && category.attributes.length > 0 && (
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
  );
  const photoNotice = photoProblemOnArrival && (
    <p className="alert alert--danger" role="alert" data-testid="photo-not-saved">
      {photoNotSavedMessage(photoProblemOnArrival)}
    </p>
  );
  const footer = (
    <section className="card row">
      <label className="checkbox">
        <input
          type="radio"
          name="allow-piece-removal"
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
  );

  /** One row per colour × piece: alert levels (both kinds of product). */
  const stockAlerts = (
    <details className="stock-alerts">
      <summary>Stock alerts (optional)</summary>
      <p className="muted small">
        {isSet
          ? 'We warn you when this many of a piece or fewer are left (normally 1). Re-stock to: the Re-stock list suggests ordering up to this many (normally 3).'
          : 'Low-stock alert: warn when this many or fewer are left. Re-stock to: the Re-stock list suggests ordering up to this many. Normally 1 and 3.'}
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
                      onChange={(e) => setSku(v.key, p.key, { lowStockLevel: int(e.target.value) })}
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
                      onChange={(e) => setSku(v.key, p.key, { restockLevel: int(e.target.value) })}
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
  );

  /** The colour / finish name box (first row of each colour). */
  const finishName = (v: Variant, vi: number) => (
    <>
      <input
        aria-label={`${isSet ? 'Colour' : 'Finish'} ${vi + 1}`}
        className="input"
        {...at(`finish-${v.key}`)}
        value={v.name}
        placeholder={isSet ? 'e.g. Grey' : undefined}
        aria-invalid={
          duplicateFinishes.has(titleCase(v.name).toLowerCase()) ||
          badField === `finish-${v.key}` ||
          undefined
        }
        onChange={(e) =>
          update({
            variants: f.variants.map((x) => (x.key === v.key ? { ...x, name: e.target.value } : x)),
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
      {duplicateFinishes.has(titleCase(v.name).toLowerCase()) && badField !== `finish-${v.key}` && (
        <span className="field__error small block">Already in the list</span>
      )}
      {fieldError(`finish-${v.key}`)}
    </>
  );
  const finishActive = (v: Variant) => (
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
  );
  /** Only a colour / finish that is not saved yet, and never the last one. */
  const finishRemove = (v: Variant, vi: number) =>
    !v.id &&
    f.variants.length > 1 && (
      <button
        type="button"
        className="btn btn--small btn--danger"
        aria-label={`Remove ${v.name || `Colour ${vi + 1}`}`}
        onClick={() => removeNewVariant(v.key)}
      >
        Remove
      </button>
    );
  const skuInput = (v: Variant, p: Piece, label: string) => {
    const k = skuKey(v.key, p.key);
    const s = f.skus[k] ?? emptySku();
    return (
      <>
        <input
          aria-label={`SKU ${label}`}
          className="input sku-input"
          {...at(`sku-${k}`)}
          placeholder="Auto"
          value={codes.get(k) ?? ''}
          readOnly={!!s.id}
          aria-invalid={
            duplicateCodes.has(codes.get(k) ?? '') || badField === `sku-${k}` || undefined
          }
          onChange={(e) =>
            setSku(v.key, p.key, { code: e.target.value.toUpperCase(), codeTouched: true })
          }
        />
        {duplicateCodes.has(codes.get(k) ?? '') && (
          <span className="field__error small block">Used twice</span>
        )}
      </>
    );
  };
  const stockCells = (v: Variant, p: Piece, label: string) => {
    const s = f.skus[skuKey(v.key, p.key)] ?? emptySku();
    return s.id && s.stock ? (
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
            onChange={(e) => setSku(v.key, p.key, { openingShowroom: int(e.target.value) })}
          />
        </td>
        <td className="num">
          <input
            aria-label={`Opening stock Warehouse ${label}`}
            className="input"
            inputMode="numeric"
            value={s.openingWarehouse}
            onChange={(e) => setSku(v.key, p.key, { openingWarehouse: int(e.target.value) })}
          />
        </td>
      </>
    );
  };
  const skuLinks = (v: Variant, p: Piece) => {
    const s = f.skus[skuKey(v.key, p.key)];
    return (
      s?.id && (
        <span className="nowrap small">
          <Link to={`/inventory/adjust?sku=${s.id}`}>Adjust / transfer</Link>
          {' · '}
          <Link to={`/inventory/skus/${s.id}`}>History</Link>
        </span>
      )
    );
  };

  return isSet ? (
    <div className="set-form stack-lg">
      <p>
        <Link to="/inventory">← Inventory</Link>
      </p>
      <h2 className="subhead">{id ? `Edit ${initial.name}` : 'Add product — set'}</h2>
      {photoNotice}

      <section className="card stack" aria-label="About the set">
        <h2 className="card__title">
          <span className="step-no">1</span>About the set
        </h2>
        <div className="form-grid">
          {categoryField}
          {nameField}
          {supplierField}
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
          {descriptionField}
          {photoField}
        </div>
      </section>

      <section className="card stack" aria-label="What comes in the set">
        <h2 className="card__title">
          <span className="step-no">2</span>What comes in the set?
        </h2>
        <p className="muted small">
          Add each piece the customer gets. Example: 1 Sofa, 1 Loveseat, 2 Chairs.
        </p>
        {f.pieces.map((piece, index) => (
          <div className="set-box" key={piece.key}>
            <div className="set-box__head">
              <strong>Piece {index + 1}</strong>
              {f.pieces.length > 1 && (
                <button
                  type="button"
                  className="btn btn--small btn--danger"
                  onClick={() => removeNewPiece(piece.key)}
                >
                  Remove piece
                </button>
              )}
            </div>
            <div className="set-box__grid">
              <div className="field">
                <label>Piece name</label>
                <input
                  aria-label={`Piece ${index + 1} name`}
                  className="input"
                  placeholder="e.g. Sofa"
                  value={piece.name}
                  onChange={(e) => updatePiece(piece.key, { name: e.target.value })}
                />
              </div>
              <div className="field">
                <label>How many in the set</label>
                <input
                  aria-label={`Piece ${index + 1} how many in the set`}
                  className="input qty-input"
                  inputMode="numeric"
                  value={f.setSizes[0]?.qty[piece.key] ?? '1'}
                  onChange={(e) =>
                    setF((s) => ({
                      ...s,
                      setSizes: s.setSizes.map((size, sizeIndex) =>
                        sizeIndex === 0
                          ? {
                              ...size,
                              qty: { ...size.qty, [piece.key]: whole(e.target.value).toString() },
                            }
                          : size,
                      ),
                    }))
                  }
                />
              </div>
              <div className="field" {...at(`dims-${piece.key}`)}>
                <span className="label">
                  {category && !category.usesDimensions ? 'Size' : 'Size W × D × H (inches)'}
                </span>
                <PieceSizeFields
                  compact
                  label={`Piece ${index + 1} `}
                  piece={piece}
                  category={category}
                  onChange={(patch) => updatePiece(piece.key, patch)}
                />
                {fieldError(`dims-${piece.key}`)}
              </div>
              {seeCost && (
                <div className="field">
                  <label>Purchase cost</label>
                  <input
                    aria-label={`Piece ${index + 1} purchase cost`}
                    className="input num"
                    inputMode="decimal"
                    value={piece.cost}
                    onChange={(e) => updatePiece(piece.key, { cost: amt(e.target.value) })}
                  />
                </div>
              )}
              <div className="field">
                {/* Every piece is its own product and can be sold alone (calculations §18). */}
                <label>Price if sold alone</label>
                <input
                  aria-label={`Piece ${index + 1} price if sold alone`}
                  className="input num"
                  inputMode="decimal"
                  {...at(`piece-price-${piece.key}`)}
                  value={piece.price}
                  onChange={(e) => updatePiece(piece.key, { price: amt(e.target.value) })}
                />
                {fieldError(`piece-price-${piece.key}`)}
              </div>
            </div>
          </div>
        ))}
        <button type="button" className="btn btn--small" onClick={addPiece}>
          Add piece
        </button>
      </section>

      <section className="card stack" aria-label="Set price">
        <h2 className="card__title">
          <span className="step-no">3</span>Set price
        </h2>
        {/* One set price (calculations §18); no other sizes. */}
        {f.setSizes.slice(0, 1).map(
          (size) =>
            size && (
              <div className="set-price" key={size.key}>
                <div className="field">
                  <label>Price for the full set (before GST)</label>
                  <input
                    aria-label="Price for the full set (before GST)"
                    className="input num"
                    inputMode="decimal"
                    {...at(`size-price-${size.key}`)}
                    value={size.price}
                    onChange={(e) =>
                      setF((s) => ({
                        ...s,
                        setSizes: s.setSizes.map((x) =>
                          x.key === size.key ? { ...x, price: amt(e.target.value) } : x,
                        ),
                      }))
                    }
                  />
                  {fieldError(`size-price-${size.key}`)}
                </div>
              </div>
            ),
        )}
        {(() => {
          const figures = sizeFigures(f.setSizes[0]!);
          if (!figures)
            return (
              <p className="muted set-saving">Type the set price to see what the customer saves.</p>
            );
          if (figures.missingPrices)
            return (
              <p className="muted set-saving">Enter each piece&apos;s price to see the saving.</p>
            );
          return (
            <>
              {figures.savings.isNegative() && (
                <p className="field__error set-saving" role="status">
                  Set price is higher than buying pieces separately (
                  {formatMoney(figures.individualTotal)}).
                </p>
              )}
              {/* Cost and profit: Owner / SEE_COST_PROFIT only (CLAUDE.md rule 10). */}
              {seeCost && (
                <p className="muted set-saving" data-testid="set-figures">
                  Set cost {formatMoney(figures.cost)} · Profit {formatMoney(figures.profit)} (
                  {figures.profitPct?.toFixed(1)}%)
                </p>
              )}
            </>
          );
        })()}
        <fieldset className="set-question">
          <legend>Can a customer buy this set with some pieces left out?</legend>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={f.allowPieceRemoval}
              onChange={(e) => update({ allowPieceRemoval: e.target.checked })}
            />
            Yes
          </label>
          {f.allowPieceRemoval && (
            <div className="set-question__choices">
              <label className="radio">
                <input
                  type="radio"
                  checked={f.pieceRemovalRule === 'KEEP_SET_DISCOUNT'}
                  onChange={() => update({ pieceRemovalRule: 'KEEP_SET_DISCOUNT' })}
                />
                Keep the set discount
                {keepExample && <span className="muted"> — e.g. {keepExample}</span>}
              </label>
              <label className="radio">
                <input
                  type="radio"
                  checked={f.pieceRemovalRule === 'INDIVIDUAL_PRICES'}
                  onChange={() => update({ pieceRemovalRule: 'INDIVIDUAL_PRICES' })}
                />
                Charge each piece&apos;s own price
                {ownExample && <span className="muted"> — e.g. {ownExample}</span>}
              </label>
            </div>
          )}
        </fieldset>
      </section>

      <section className="card stack" aria-label="Colours and opening stock">
        <h2 className="card__title">
          <span className="step-no">4</span>Colours and opening stock
        </h2>
        <p className="muted small">
          Add each colour you sell. Then type how many of each piece you have.
        </p>
        <button
          type="button"
          className="btn btn--small"
          onClick={() => setShowCodes((shown) => !shown)}
        >
          Show product codes
        </button>
        {f.variants.map((variant, vi) => (
          <div className="set-box" key={variant.key}>
            <div className="set-box__head">
              <div className="set-colour-name">{finishName(variant, vi)}</div>
              {finishActive(variant)}
              {finishRemove(variant, vi)}
            </div>
            <table
              className="table form-table set-stock"
              aria-label={`Stock ${variant.name || `Colour ${vi + 1}`}`}
            >
              <thead>
                <tr>
                  <th>Piece</th>
                  {showCodes && <th>Product code</th>}
                  <th className="num">Showroom</th>
                  <th className="num">Warehouse</th>
                </tr>
              </thead>
              <tbody>
                {rowPieces.map((piece) => (
                  <tr key={piece.key}>
                    <td>{piece.name || 'Piece'}</td>
                    {showCodes && (
                      <td>
                        {skuInput(
                          variant,
                          piece,
                          `${variant.name || `Colour ${vi + 1}`} ${piece.name || 'Piece'}`,
                        )}
                      </td>
                    )}
                    {stockCells(
                      variant,
                      piece,
                      `${variant.name || `Colour ${vi + 1}`} ${piece.name || 'Piece'}`,
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <button type="button" className="btn btn--small" onClick={addVariant}>
          Add colour
        </button>
        {stockAlerts}
        {(() => {
          const figures = sizeFigures(f.setSizes[0]!);
          if (!figures || figures.missingPrices || figures.savings.isNegative()) return null;
          const summary = setSummary({
            setPrice: f.setSizes[0]!.price,
            pieces: f.pieces
              .filter((piece) => whole(f.setSizes[0]!.qty[piece.key] ?? '1') > 0)
              .map((piece) => ({
                individualPrice: piece.price || '0',
                cost: piece.cost || '0',
                quantity: whole(f.setSizes[0]!.qty[piece.key] ?? '1'),
              })),
          });
          if (id) {
            const firstVariant = f.variants[0];
            const stockParts = rowPieces.map((piece) =>
              Math.floor(
                (f.skus[skuKey(firstVariant?.key ?? '', piece.key)]?.stock?.available ?? 0) /
                  Math.max(1, whole(f.setSizes[0]!.qty[piece.key] ?? '1')),
              ),
            );
            const fullSets = stockParts.length ? Math.min(...stockParts) : 0;
            return (
              <>
                <p className="set-summary" data-testid="set-saving">
                  Bought one by one: {formatMoney(summary.individualTotal)}. Customer saves{' '}
                  {formatMoney(summary.savings)}.
                </p>
                <p className="muted small" data-testid="full-sets-0">
                  You can sell {fullSets} full sets in {firstVariant?.name || 'Grey'}.
                </p>
                <p className="set-summary">
                  <strong>{initial.name}</strong> · {rowPieces.length} pieces ·{' '}
                  {firstVariant?.name || 'Colour'} · set price{' '}
                  {formatMoney(money(f.setSizes[0]!.price))} · full sets in stock: {fullSets}
                </p>
              </>
            );
          }
          return (
            <>
              <p className="set-summary" data-testid="set-saving">
                Bought one by one: {formatMoney(summary.individualTotal)}. Customer saves{' '}
                {formatMoney(summary.savings)}.
              </p>
              {(() => {
                const firstVariant = f.variants[0];
                const stockParts = rowPieces.map((piece) => {
                  const sku = f.skus[skuKey(firstVariant?.key ?? '', piece.key)];
                  const units =
                    Number(sku?.openingShowroom ?? '0') + Number(sku?.openingWarehouse ?? '0');
                  return Math.floor(
                    units / Math.max(1, whole(f.setSizes[0]!.qty[piece.key] ?? '1')),
                  );
                });
                const fullSets = stockParts.length ? Math.min(...stockParts) : 0;
                return (
                  <p className="muted small" data-testid="full-sets-0">
                    You can sell {fullSets} full sets in {firstVariant?.name || 'Grey'}.
                  </p>
                );
              })()}
            </>
          );
        })()}
      </section>

      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <section className="card row">
        <span className="muted set-saving">The set and its pieces are saved together.</span>
        <span style={{ flex: 1 }} />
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
  ) : (
    <div className="stack-lg">
      <p>
        <Link to="/inventory">← Inventory</Link>
      </p>
      <h2 className="subhead">{id ? `Edit ${initial.name}` : 'Add product — single item'}</h2>
      {photoNotice}

      <section className="card stack" aria-label="Product details">
        <h2 className="card__title">Product details</h2>
        <div className="form-grid">
          {categoryField}
          {nameField}
          {supplierField}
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
          {descriptionField}
          {photoField}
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
            <label htmlFor="p-price">Selling price (before GST) — default for new finishes</label>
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
        </div>
      </section>

      {category && category.attributes.length > 0 && (
        <section className="card stack" aria-label={`${category.name} details`}>
          <h2 className="card__title">{category.name} details</h2>
          {attributeFields}
          <p className="muted small">
            These fields change with the category (Settings → Categories). * = required.
          </p>
        </section>
      )}

      <section className="card stack" aria-label="Finish variants & stock">
        <h2 className="card__title">Finish variants &amp; stock</h2>
        <div className="table-scroll">
          <table className="table form-table" aria-label="Finishes">
            <thead>
              <tr>
                <th>Finish</th>
                <th>SKU</th>
                {seeCost && <th className="num">Cost</th>}
                <th className="num">Price</th>
                <th className="num">Showroom</th>
                <th className="num">Warehouse</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {f.variants.map((v, vi) =>
                rowPieces.map((p) => {
                  const s = f.skus[skuKey(v.key, p.key)] ?? emptySku();
                  const label = v.name || `Colour ${vi + 1}`;
                  return (
                    <tr key={`${v.key}|${p.key}`}>
                      <td>
                        {finishName(v, vi)}
                        {finishActive(v)}
                        {finishRemove(v, vi)}
                      </td>
                      <td>{skuInput(v, p, label)}</td>
                      {seeCost && (
                        <td className="num">
                          <input
                            aria-label={`Cost ${label}`}
                            className="input"
                            inputMode="decimal"
                            value={s.cost}
                            onChange={(e) =>
                              setSku(v.key, p.key, {
                                cost: amt(e.target.value),
                                costTouched: true,
                              })
                            }
                          />
                        </td>
                      )}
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
                      {stockCells(v, p, label)}
                      <td>{skuLinks(v, p)}</td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>
        </div>
        <div>
          <button type="button" className="btn btn--small" onClick={addVariant}>
            Add finish / colour
          </button>
        </div>
        {stockAlerts}
        <p className="muted small">
          {id
            ? 'Stock of saved SKUs is shown, not typed: change it with “Adjust / transfer” (reason, PIN, history). A new colour gets its opening stock here.'
            : 'Showroom and Warehouse here are the opening stock.'}
        </p>
      </section>

      {footer}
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
