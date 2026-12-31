import {
  formatDimensions,
  formatMoney,
  isInches,
  money,
  parseDimensions,
  restockLevelProblem,
  titleCase,
} from '@hcf/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';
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
interface FormState {
  name: string;
  categoryId: string;
  supplierId: string;
  newSupplierName: string;
  taxCategoryId: string;
  description: string;
  isActive: boolean;
  /** "Also sell on its own": off = shown on the sale screen only inside its set. */
  sellOnItsOwn: boolean;
  attributes: Record<string, string>;
  pieces: Piece[];
  variants: Variant[];
  skus: Record<string, Sku>;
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
  isActive: boolean;
  sellOnItsOwn: boolean;
  hasPhoto: boolean;
  pieces: {
    id: string;
    key: string;
    name: string;
    dimensions: string | null;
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

function blankForm(): FormState {
  const v = newKey('v');
  return {
    name: '',
    categoryId: '',
    supplierId: '',
    newSupplierName: '',
    taxCategoryId: '',
    description: '',
    isActive: true,
    sellOnItsOwn: true,
    attributes: {},
    pieces: [{ key: MAIN, name: '', width: '', depth: '', height: '', size: '' }],
    variants: [{ key: v, name: '', isActive: true }],
    skus: { [skuKey(v, MAIN)]: emptySku() },
  };
}

function fromDetail(d: ProductDetail): FormState {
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
    sellOnItsOwn: d.sellOnItsOwn,
    attributes: Object.fromEntries(Object.entries(d.attributes).map(([k, v]) => [k, String(v)])),
    pieces: d.pieces.map((p) => ({
      id: p.id,
      key: MAIN,
      name: p.name,
      ...(parseDimensions(p.dimensions ?? '') ?? { width: '', depth: '', height: '' }),
      // Not W × D × H: the size of a category that uses sizes (Beds).
      size: p.dimensions && !parseDimensions(p.dimensions) ? p.dimensions : '',
    })),
    variants: d.variants.map((v) => ({ id: v.id, key: v.key, name: v.name, isActive: v.isActive })),
    skus: Object.fromEntries(
      Object.entries(skus).map(([k, s]) => [skuKey(k.split('|')[0]!, MAIN), s]),
    ),
  };
}

/** Add / edit a single item (ProductEdit and AddProductDining mock-ups). Sets: SetFormPage. */
export function ProductFormPage({ me }: { me: Me; sellAs?: 'SINGLE' }) {
  const { id } = useParams();
  const productDetail = useQuery({
    queryKey: ['products', id],
    queryFn: () => api<ProductDetail>(`/products/${id}`),
    enabled: !!id,
  });
  if (id && !productDetail.data) {
    return (
      <section className="card">
        <LoadState query={productDetail} />
      </section>
    );
  }
  const product = productDetail.data;
  // A set has its own form (SetFormPage).
  if (product?.sellAs === 'SET') return <Navigate to={`/inventory/sets/${product.id}`} replace />;
  return (
    <ProductForm
      key={id ?? 'new'}
      me={me}
      id={id ?? null}
      initial={product ? fromDetail(product) : blankForm()}
      hasPhoto={!!product?.hasPhoto}
    />
  );
}

function ProductForm({
  me,
  id,
  initial,
  hasPhoto,
}: {
  me: Me;
  id: string | null;
  initial: FormState;
  hasPhoto: boolean;
}) {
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
  /** A single item has one piece. */
  const activePieces = f.pieces.slice(0, 1);
  const rowPieces = activePieces;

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
      for (const p of s.pieces.slice(0, 1)) {
        // A new finish starts empty except the defaults.
        skus[skuKey(v, p.key)] = emptySku(topPrice, topCost);
      }
      return { ...s, variants: [...s.variants, { key: v, name: '', isActive: true }], skus };
    });

  const updatePiece = (key: string, patch: Partial<Piece>) =>
    setF((s) => ({ ...s, pieces: s.pieces.map((p) => (p.key === key ? { ...p, ...patch } : p)) }));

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
   * The SKU of every row as it will be saved, upper-case. Staff type it or press "Generate"
   * (client 2026-12-31); a new row stays empty until then and cannot be saved empty.
   */
  const codes = useMemo(() => {
    const out = new Map<string, string>();
    for (const v of f.variants)
      for (const p of activePieces) {
        const k = skuKey(v.key, p.key);
        out.set(k, (f.skus[k]?.code ?? '').trim().toUpperCase());
      }
    return out;
  }, [f, activePieces]);
  const [generating, setGenerating] = useState<string | null>(null);
  /** "Generate": the usual PRODUCT-COLOUR code, unique in the shop and in this form. */
  const generateSku = async (v: Variant, p: Piece) => {
    const k = skuKey(v.key, p.key);
    setGenerating(k);
    try {
      const r = await api<{ code: string }>('/products/sku-suggestion', {
        method: 'POST',
        body: {
          product: f.name.trim(),
          variant: v.name.trim(),
          ...(id ? { productId: id } : {}),
          taken: [...codes].filter(([other, c]) => other !== k && c !== '').map(([, c]) => c),
        },
      });
      setSku(v.key, p.key, { code: r.code, codeTouched: true });
    } catch (e) {
      setError(errorMessage(e), `sku-${k}`);
    } finally {
      setGenerating(null);
    }
  };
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

  const singleProfit =
    isAmount(topPrice) && isAmount(topCost) && money(topPrice).greaterThan(0)
      ? {
          profit: money(topPrice).minus(topCost),
          pct: percent(money(topPrice).minus(topCost), topPrice),
        }
      : null;

  /** The cost of each saved colour as it was loaded (see the payload). */
  const initialCost = useMemo(
    () =>
      new Map(
        Object.values(initial.skus).flatMap((x) => (x.id ? [[x.id, x.cost.trim()] as const] : [])),
      ),
    [initial],
  );

  const payload = useMemo(() => {
    const pieces = activePieces.map((p) => ({
      ...(p.id ? { id: p.id } : {}),
      key: p.id ?? p.key,
      name: f.name.trim() || 'Item',
      dimensions:
        category && !category.usesDimensions
          ? p.size.trim() || null
          : isInches(p.width) && isInches(p.depth) && isInches(p.height)
            ? formatDimensions({ width: p.width, depth: p.depth, height: p.height })
            : null,
    }));
    const pieceKeyOf = (p: Piece) => p.id ?? p.key;
    return {
      name: f.name.trim(),
      categoryId: f.categoryId,
      supplierId: f.supplierId && f.supplierId !== 'new' ? f.supplierId : null,
      newSupplierName: f.supplierId === 'new' ? f.newSupplierName.trim() || null : null,
      taxCategoryId,
      description: f.description.trim() || null,
      sellAs: 'SINGLE' as const,
      attributes: Object.fromEntries(
        (category?.attributes ?? []).map((a) => {
          const v = f.attributes[a.name]?.trim() ?? '';
          return [a.name, v === '' ? null : a.type === 'NUMBER' ? Number(v) : v];
        }),
      ),
      isActive: f.isActive,
      sellOnItsOwn: f.sellOnItsOwn,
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
            // A saved colour's cost is the average from goods in (4 decimals): it is only sent
            // when the Owner changed it here, so saving never rounds it to cents.
            ...(seeCost && (!s.id || s.cost.trim() !== (initialCost.get(s.id) ?? ''))
              ? { cost: s.cost.trim() || '0' }
              : {}),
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
    };
  }, [f, activePieces, category, seeCost, taxCategoryId, initialCost]);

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
    const unnamed = f.variants.find((v) => !v.name.trim());
    if (unnamed)
      return setError(
        'This finish has no name: type one, or remove the row.',
        `finish-${unnamed.key}`,
      );
    if (duplicateFinishes.size) {
      const twin = f.variants.filter((v) =>
        duplicateFinishes.has(titleCase(v.name).toLowerCase()),
      )[1];
      return setError(
        `“${titleCase([...duplicateFinishes][0]!)}” is there twice: each finish once.`,
        twin ? `finish-${twin.key}` : undefined,
      );
    }
    const noCode = [...codes].find(([, c]) => c === '');
    if (noCode)
      return setError('Type a SKU for every finish, or press Generate.', `sku-${noCode[0]}`);
    if (duplicateCodes.size) {
      const [k] = [...codes].filter(([, c]) => duplicateCodes.has(c))[1] ?? [];
      return setError(
        `SKU ${[...duplicateCodes][0]!} is used twice in this form.`,
        k ? `sku-${k}` : undefined,
      );
    }
    const noPrice = f.variants.find((x) => !isAmount(f.skus[skuKey(x.key, MAIN)]?.price ?? ''));
    if (noPrice)
      return setError(
        'Every selling price must be an amount like 249.00.',
        `price-${skuKey(noPrice.key, MAIN)}`,
      );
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
      <label
        className="checkbox"
        title="Off: the sale screen shows this item only inside its set. Its exact name or SKU still finds it."
      >
        <input
          type="checkbox"
          checked={f.sellOnItsOwn}
          onChange={(e) => update({ sellOnItsOwn: e.target.checked })}
        />
        Also sell on its own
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
        Low-stock alert: warn when this many or fewer are left. Re-stock to: the Re-stock list
        suggests ordering up to this many. Normally 1 and 3.
      </p>
      <table className="table form-table" aria-label="Stock alerts">
        <thead>
          <tr>
            <th>Finish</th>
            <th className="num">Low-stock alert</th>
            <th className="num">Re-stock to</th>
          </tr>
        </thead>
        <tbody>
          {f.variants.flatMap((v, vi) =>
            rowPieces.map((p) => {
              const s = f.skus[skuKey(v.key, p.key)] ?? emptySku();
              const label = v.name || `Colour ${vi + 1}`;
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
        aria-label={`Finish ${vi + 1}`}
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
        <span className="sku-field">
          <input
            aria-label={`SKU ${label}`}
            className="input sku-input"
            {...at(`sku-${k}`)}
            placeholder="Type SKU"
            required
            value={s.code}
            readOnly={!!s.id}
            aria-invalid={
              duplicateCodes.has(codes.get(k) ?? '') || badField === `sku-${k}` || undefined
            }
            onChange={(e) =>
              setSku(v.key, p.key, { code: e.target.value.toUpperCase(), codeTouched: true })
            }
          />
          {!s.id && (
            <button
              type="button"
              className="btn btn--small"
              aria-label={`Generate a SKU for ${label}`}
              title={
                f.name.trim() && v.name.trim()
                  ? 'Fill in a unique SKU from the product and finish names'
                  : 'Type the product name and the finish first'
              }
              disabled={!f.name.trim() || !v.name.trim() || generating === k}
              onClick={() => void generateSku(v, p)}
            >
              {generating === k ? '…' : 'Generate'}
            </button>
          )}
        </span>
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

  return (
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
type PieceSize = Pick<Piece, 'key' | 'width' | 'depth' | 'height' | 'size'>;

/** Width × depth × height in inches, or the category's size (Beds). Also used by the set form. */
export function PieceSizeFields({
  piece,
  category,
  onChange,
  label = '',
  compact = false,
}: {
  piece: PieceSize;
  category: Category | undefined;
  onChange: (patch: Partial<PieceSize>) => void;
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
