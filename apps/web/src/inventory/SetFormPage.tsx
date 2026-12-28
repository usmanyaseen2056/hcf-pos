/**
 * Add / edit a set (Inventory → Add set; AddProductSet mock-up, four numbered cards).
 *
 * A set is built from single products (calculations.md §18). Each piece is a product the shop
 * already sells (same stock) or a new one made with the set ("Tess Sofa Set — Sofa"). Each colour of
 * the set says which colour of every piece it uses (or adds a new colour to that piece) and has its
 * own set price (owner, 2026-12-22). The whole set is saved by the server in ONE transaction.
 *
 * A piece that already exists is shown, not edited, here: its name, price and cost are changed on
 * the item's own page ("Edit item"), so a price lives in one place only.
 */
import {
  formatDimensions,
  formatMoney,
  isInches,
  money,
  restockLevelProblem,
  setSummary,
  suggestSkuCode,
  titleCase,
} from '@hcf/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import type { Me } from '../api/session';
import { photoTypeProblem } from '../photo';
import { LoadState } from '../settings/common';
import { STOCK_LISTS, useCategories, useSuppliers, useTaxCategories, type Category } from './api';
import { NewCategoryDialog } from './NewCategoryDialog';
import { PieceSizeFields } from './ProductFormPage';
import { photoNotSavedMessage, uploadPhoto } from './productSave';
import { KEEP_DISCOUNT_CONFIRM, needsKeepDiscountConfirm, piecesAloneTable } from './setLeftOut';
import './set-form.css';

const NEW_CATEGORY = '__new_category__';

/** One colour of a product the shop already sells. */
export interface ItemColour {
  skuId: string;
  variant: string;
  code: string;
  price: string;
  cost?: string;
  isActive: boolean;
  showroom: number;
  warehouse: number;
  available: number;
}

/** A product found by the piece search (GET /sets/items). */
interface FoundItem {
  id: string;
  name: string;
  category: string;
  colours: ItemColour[];
}

interface SetDetail {
  id: string;
  name: string;
  categoryId: string;
  taxCategoryId: string;
  description: string | null;
  attributes: Record<string, string | number>;
  allowPieceRemoval: boolean;
  pieceRemovalRule: Rule;
  isActive: boolean;
  hasPhoto: boolean;
  items: {
    id: string;
    itemId: string;
    name: string;
    itemActive: boolean;
    quantity: number;
    colours: ItemColour[];
  }[];
  versions: {
    id: string;
    name: string;
    isActive: boolean;
    skus: Record<string, string>;
    setPrice: string;
  }[];
}

type Rule = 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES';

interface Piece {
  key: string;
  /** The SetItem, when the set is saved. */
  setItemId?: string;
  source: 'new' | 'existing';
  quantity: string;
  // A new piece:
  name: string;
  width: string;
  depth: string;
  height: string;
  size: string;
  /** The same for every colour of a new piece. */
  price: string;
  cost: string;
  // A piece the shop already sells:
  itemId?: string;
  itemName?: string;
  colours?: ItemColour[];
}

/** A new colour of a piece: made with the set. */
interface NewColour {
  kind: 'new';
  code: string;
  /** Existing pieces only (a new piece takes the piece's price and cost). */
  price: string;
  cost: string;
  lowStockLevel: string;
  restockLevel: string;
  openingShowroom: string;
  openingWarehouse: string;
}
type Pick = { kind: 'sku'; skuId: string } | NewColour;

interface Colour {
  key: string;
  id?: string;
  name: string;
  isActive: boolean;
  /** This colour's price for the full set, before GST. */
  setPrice: string;
  /** Piece key → what this colour uses of it. Not set yet = chosen automatically when it can be. */
  picks: Record<string, Pick>;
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
  pieceRemovalRule: Rule;
  pieces: Piece[];
  colours: Colour[];
}

const isAmount = (v: string) => /^\d{1,8}(\.\d{1,2})?$/.test(v.trim());
const whole = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : 0);
const int = (v: string) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
const amt = (v: string) => v.replace(/[^\d.]/g, '').replace(/^0+(?=\d)/, '');
let nextKey = 0;
const newKey = (prefix: string) => `${prefix}${(nextKey += 1)}`;

const newPiece = (): Piece => ({
  key: newKey('p'),
  source: 'new',
  quantity: '1',
  name: '',
  width: '',
  depth: '',
  height: '',
  size: '',
  price: '',
  cost: '',
});
const newColourPick = (price = '', cost = ''): NewColour => ({
  kind: 'new',
  code: '',
  price,
  cost,
  lowStockLevel: '1',
  restockLevel: '3',
  openingShowroom: '0',
  openingWarehouse: '0',
});

/** A new set (owner 2026-12-28): pieces left out are charged at their own prices by default. */
export function blankForm(): FormState {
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
    pieceRemovalRule: 'INDIVIDUAL_PRICES',
    pieces: [newPiece(), newPiece()],
    colours: [{ key: newKey('c'), name: '', isActive: true, setPrice: '', picks: {} }],
  };
}

function fromDetail(d: SetDetail): FormState {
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
    pieces: d.items.map((i) => ({
      key: i.itemId,
      setItemId: i.id,
      source: 'existing',
      quantity: String(i.quantity),
      name: '',
      width: '',
      depth: '',
      height: '',
      size: '',
      price: '',
      cost: '',
      itemId: i.itemId,
      itemName: i.name,
      colours: i.colours,
    })),
    colours: d.versions.map((v) => ({
      key: v.id,
      id: v.id,
      name: v.name,
      isActive: v.isActive,
      setPrice: v.setPrice,
      picks: Object.fromEntries(
        Object.entries(v.skus).map(([itemId, skuId]): [string, Pick] => [
          itemId,
          { kind: 'sku', skuId },
        ]),
      ),
    })),
  };
}

/** "Price if sold alone $1,000.00" or "$1,000.00 – $1,100.00" when the colours differ. */
function priceRange(values: string[]): string {
  if (!values.length) return '—';
  const sorted = [...values].sort((a, b) => money(a).comparedTo(money(b)));
  const low = sorted[0]!;
  const high = sorted[sorted.length - 1]!;
  return money(low).equals(money(high))
    ? formatMoney(low)
    : `${formatMoney(low)} – ${formatMoney(high)}`;
}

export function SetFormPage({ me }: { me: Me }) {
  const { id } = useParams();
  const detail = useQuery({
    queryKey: ['sets', id],
    queryFn: () => api<SetDetail>(`/sets/${id}`),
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
    <SetForm
      key={id ?? 'new'}
      me={me}
      id={id ?? null}
      initial={detail.data ? fromDetail(detail.data) : blankForm()}
      hasPhoto={!!detail.data?.hasPhoto}
    />
  );
}

function SetForm({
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
  const [problem, setProblem] = useState<{
    message: string;
    form: FormState;
    field?: string;
  } | null>(null);
  const error = problem && problem.form === f ? problem.message : null;
  const badField = problem && problem.form === f ? problem.field : undefined;
  const setError = (message: string | null, field?: string) =>
    setProblem(message ? { message, form: f, ...(field ? { field } : {}) } : null);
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
  const photoProblemOnArrival =
    (useLocation().state as { photoProblem?: string } | null)?.photoProblem ?? null;
  const [showCodes, setShowCodes] = useState(false);
  const categories = useCategories();
  const [addingCategory, setAddingCategory] = useState(false);
  const suppliers = useSuppliers();
  const tax = useTaxCategories();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const update = (patch: Partial<FormState>) => setF((s) => ({ ...s, ...patch }));
  const taxCategoryId = f.taxCategoryId || tax.data?.find((t) => t.isTaxable)?.id || '';
  const category: Category | undefined = categories.data?.find((c) => c.id === f.categoryId);

  // ── Changing the form ─────────────────────────────────────────────────
  const updatePiece = (key: string, patch: Partial<Piece>) =>
    setF((s) => ({ ...s, pieces: s.pieces.map((p) => (p.key === key ? { ...p, ...patch } : p)) }));
  const removePiece = (key: string) =>
    setF((s) => ({
      ...s,
      pieces: s.pieces.filter((p) => p.key !== key),
      colours: s.colours.map((c) => ({
        ...c,
        picks: Object.fromEntries(Object.entries(c.picks).filter(([k]) => k !== key)),
      })),
    }));
  const chooseItem = (key: string, item: FoundItem | null) =>
    setF((s) => ({
      ...s,
      pieces: s.pieces.map((p) =>
        p.key === key
          ? item
            ? { ...p, itemId: item.id, itemName: item.name, colours: item.colours }
            : { ...p, itemId: undefined, itemName: undefined, colours: undefined }
          : p,
      ),
      // A different product: its colours are chosen again.
      colours: s.colours.map((c) => ({
        ...c,
        picks: Object.fromEntries(Object.entries(c.picks).filter(([k]) => k !== key)),
      })),
    }));
  const setPick = (colourKey: string, pieceKey: string, pick: Pick | null) =>
    setF((s) => ({
      ...s,
      colours: s.colours.map((c) => {
        if (c.key !== colourKey) return c;
        const picks = { ...c.picks };
        if (pick) picks[pieceKey] = pick;
        else delete picks[pieceKey];
        return { ...c, picks };
      }),
    }));
  const updateNewPick = (colourKey: string, pieceKey: string, patch: Partial<NewColour>) =>
    setF((s) => ({
      ...s,
      colours: s.colours.map((c) => {
        if (c.key !== colourKey) return c;
        const old = c.picks[pieceKey];
        const base = old?.kind === 'new' ? old : newColourPick();
        return { ...c, picks: { ...c.picks, [pieceKey]: { ...base, ...patch } } };
      }),
    }));
  const updateColour = (key: string, patch: Partial<Colour>) =>
    setF((s) => ({
      ...s,
      colours: s.colours.map((c) => (c.key === key ? { ...c, ...patch } : c)),
    }));
  const addColour = () =>
    setF((s) => ({
      ...s,
      colours: [
        ...s.colours,
        // A new colour starts at the first colour's set price; change it if it differs.
        {
          key: newKey('c'),
          name: '',
          isActive: true,
          setPrice: s.colours[0]?.setPrice ?? '',
          picks: {},
        },
      ],
    }));
  const removeColour = (key: string) =>
    setF((s) => ({ ...s, colours: s.colours.filter((c) => c.key !== key) }));

  // ── What each colour uses of each piece ───────────────────────────────
  /**
   * The colour of a piece this set colour uses: the one chosen, else (a piece the shop already has)
   * its colour with the same name, or its only colour. A new piece always gets a new colour.
   */
  const pickOf = (c: Colour, p: Piece): Pick | null => {
    const chosen = c.picks[p.key];
    if (p.source === 'new') return chosen?.kind === 'new' ? chosen : newColourPick();
    if (chosen) return chosen;
    const colours = (p.colours ?? []).filter((x) => x.isActive);
    const same = colours.find((x) => x.variant.toLowerCase() === c.name.trim().toLowerCase());
    if (same) return { kind: 'sku', skuId: same.skuId };
    if (colours.length === 1) return { kind: 'sku', skuId: colours[0]!.skuId };
    return null;
  };
  const colourOf = (p: Piece, skuId: string) => p.colours?.find((x) => x.skuId === skuId);
  /** One unit's price (and cost) of a piece in this colour; null when not known yet. */
  const unitOf = (c: Colour, p: Piece): { price: string; cost: string } | null => {
    const pick = pickOf(c, p);
    if (!pick) return null;
    if (p.source === 'new')
      return isAmount(p.price) ? { price: p.price, cost: p.cost || '0' } : null;
    if (pick.kind === 'new')
      return isAmount(pick.price) ? { price: pick.price, cost: pick.cost || '0' } : null;
    const x = colourOf(p, pick.skuId);
    return x ? { price: x.price, cost: x.cost ?? '0' } : null;
  };
  const piecesReady = (p: Piece) => (p.source === 'new' ? p.name.trim() !== '' : !!p.itemId);

  /** Saving, cost and profit of one colour, from the numbers on the screen. */
  const figuresOf = (c: Colour) => {
    const parts = f.pieces.map((p) => ({ p, unit: unitOf(c, p), quantity: whole(p.quantity) }));
    if (!parts.length || parts.some((x) => !x.unit || x.quantity < 1)) return null;
    if (!isAmount(c.setPrice)) return null;
    return setSummary({
      setPrice: c.setPrice,
      pieces: parts.map((x) => ({
        individualPrice: x.unit!.price,
        cost: x.unit!.cost,
        quantity: x.quantity,
      })),
    });
  };
  /** Each piece bought alone under `rule`, with the first colour's real prices (client 2026-12-28). */
  const aloneRows = (rule: Rule) => {
    const first = f.colours[0];
    if (!first || !isAmount(first.setPrice)) return [];
    const parts = f.pieces.map((p) => ({ p, unit: unitOf(first, p), quantity: whole(p.quantity) }));
    if (!parts.length || parts.some((x) => !x.unit || x.quantity < 1 || !pieceName(x.p))) return [];
    return piecesAloneTable(
      first.setPrice,
      rule,
      parts.map((x) => ({ name: pieceName(x.p), price: x.unit!.price, quantity: x.quantity })),
    );
  };
  /**
   * Full sets of a colour from the pieces' stock: what is available of a colour that exists, or the
   * opening stock typed for a new one (calculations §11). Null while a piece is not chosen.
   */
  const fullSetsOf = (c: Colour): number | null => {
    const parts = f.pieces.filter(piecesReady).map((p) => {
      const pick = pickOf(c, p);
      if (!pick) return null;
      const units =
        pick.kind === 'new'
          ? whole(pick.openingShowroom) + whole(pick.openingWarehouse)
          : (colourOf(p, pick.skuId)?.available ?? 0);
      return Math.floor(units / Math.max(1, whole(p.quantity)));
    });
    if (!parts.length || parts.some((x) => x === null)) return null;
    return Math.min(...(parts as number[]));
  };
  const pieceName = (p: Piece) =>
    p.source === 'new' ? p.name.trim() : (p.itemName ?? '').replace(/^.* — /, '');

  /** The SKU each new colour will get when its code is not typed (the server makes the same). */
  const suggested = useMemo(() => {
    const out = new Map<string, string>();
    const taken = new Set<string>();
    for (const c of f.colours) {
      for (const p of f.pieces) {
        const pick = c.picks[p.key];
        if (pick?.kind === 'new' && pick.code.trim()) taken.add(pick.code.trim().toUpperCase());
      }
    }
    for (const c of f.colours) {
      for (const p of f.pieces) {
        const product = p.source === 'new' ? `${f.name.trim()} — ${p.name.trim()}` : p.itemName;
        if (!c.name.trim() || !f.name.trim() || !product) continue;
        const code = suggestSkuCode({ product, piece: null, variant: c.name }, taken);
        taken.add(code);
        out.set(`${c.key}|${p.key}`, code);
      }
    }
    return out;
  }, [f]);

  // ── Saving ────────────────────────────────────────────────────────────
  const dimensionsOf = (p: Piece) =>
    category && !category.usesDimensions
      ? p.size.trim() || null
      : isInches(p.width) && isInches(p.depth) && isInches(p.height)
        ? formatDimensions({ width: p.width, depth: p.depth, height: p.height })
        : null;

  const payload = () => ({
    name: f.name.trim(),
    categoryId: f.categoryId,
    taxCategoryId,
    supplierId: f.supplierId && f.supplierId !== 'new' ? f.supplierId : null,
    newSupplierName: f.supplierId === 'new' ? f.newSupplierName.trim() || null : null,
    description: f.description.trim() || null,
    attributes: Object.fromEntries(
      (category?.attributes ?? []).map((a) => {
        const v = f.attributes[a.name]?.trim() ?? '';
        return [a.name, v === '' ? null : a.type === 'NUMBER' ? Number(v) : v];
      }),
    ),
    isActive: f.isActive,
    allowPieceRemoval: f.allowPieceRemoval,
    pieceRemovalRule: f.pieceRemovalRule,
    setDiscount: null,
    items: f.pieces.map((p) => ({
      ...(p.setItemId ? { id: p.setItemId } : {}),
      key: p.key,
      ...(p.source === 'existing'
        ? { itemId: p.itemId }
        : { newItem: { name: p.name.trim(), dimensions: dimensionsOf(p) } }),
      quantity: whole(p.quantity),
      discount: null,
    })),
    versions: f.colours.map((c) => ({
      ...(c.id ? { id: c.id } : {}),
      name: titleCase(c.name),
      isActive: c.isActive,
      setPrice: c.setPrice.trim(),
      skus: Object.fromEntries(
        f.pieces.map((p): [string, unknown] => {
          const pick = pickOf(c, p)!;
          if (pick.kind === 'sku') return [p.key, pick.skuId];
          const price = p.source === 'new' ? p.price : pick.price;
          const cost = p.source === 'new' ? p.cost : pick.cost;
          return [
            p.key,
            {
              code: pick.code.trim(),
              price: price.trim(),
              ...(seeCost ? { cost: cost.trim() || '0' } : {}),
              lowStockLevel: whole(pick.lowStockLevel),
              restockLevel: whole(pick.restockLevel),
              openingShowroom: whole(pick.openingShowroom),
              openingWarehouse: whole(pick.openingWarehouse),
            },
          ];
        }),
      ),
    })),
  });

  /** The first problem on the screen, with the field it is about; null = ready to save. */
  function check(): [string, string?] | null {
    if (photoFile) {
      const wrong = photoTypeProblem(photoFile);
      if (wrong) return [wrong, 'photo'];
    }
    if (!f.categoryId) return ['Choose a category.', 'category'];
    if (!f.name.trim()) return ['Write the product name.', 'name'];
    const missing = (category?.attributes ?? []).find(
      (a) => a.isRequired && !(f.attributes[a.name] ?? '').trim(),
    );
    if (missing)
      return [`${missing.name} is required for ${category!.name}.`, `attr-${missing.name}`];
    for (const [i, p] of f.pieces.entries()) {
      if (p.source === 'existing' && !p.itemId)
        return [`Choose the product for piece ${i + 1}.`, `piece-search-${p.key}`];
      if (p.source === 'new' && !p.name.trim())
        return ['Every piece needs a name.', `piece-name-${p.key}`];
      if (whole(p.quantity) < 1) return ['How many in the set: at least 1.', `piece-qty-${p.key}`];
      if (p.source === 'new' && (!category || category.usesDimensions)) {
        const given = [p.width, p.depth, p.height].filter((x) => x.trim() !== '');
        if (given.length > 0 && !(given.length === 3 && given.every(isInches)))
          return [
            'Fill in width, depth and height in inches (e.g. 88, 35, 31), or leave all three empty.',
            `dims-${p.key}`,
          ];
      }
      if (p.source === 'new' && !isAmount(p.price))
        return ['Every selling price must be an amount like 249.00.', `piece-price-${p.key}`];
    }
    const chosen = f.pieces.flatMap((p) => (p.itemId ? [p.itemId] : []));
    if (new Set(chosen).size !== chosen.length)
      return ['A product is in the set twice: change its “How many” instead.'];
    const seen = new Set<string>();
    for (const c of f.colours) {
      const name = titleCase(c.name).toLowerCase();
      if (!name) return ['This colour has no name: type one, or remove it.', `colour-${c.key}`];
      if (seen.has(name))
        return [`“${titleCase(c.name)}” is there twice: each colour once.`, `colour-${c.key}`];
      seen.add(name);
    }
    for (const c of f.colours) {
      for (const p of f.pieces) {
        const pick = pickOf(c, p);
        if (!pick)
          return [
            `Choose which colour of ${pieceName(p)} the ${titleCase(c.name)} set uses.`,
            `pick-${c.key}|${p.key}`,
          ];
        if (pick.kind === 'new' && p.source === 'existing' && !isAmount(pick.price))
          return [
            'Write the price of the new colour, like 249.00.',
            `pick-price-${c.key}|${p.key}`,
          ];
      }
      if (!isAmount(c.setPrice))
        return [
          f.colours.length > 1
            ? `Write the set price of ${titleCase(c.name)}, like 3599.99.`
            : 'Write the set price, like 3599.99.',
          `set-price-${c.key}`,
        ];
      const figures = figuresOf(c);
      if (figures?.savings.isNegative())
        return [
          `The set price of ${titleCase(c.name)} is more than the pieces bought one by one (${formatMoney(figures.individualTotal)}).`,
          `set-price-${c.key}`,
        ];
    }
    const codes = f.colours.flatMap((c) =>
      f.pieces.flatMap((p) => {
        const pick = c.picks[p.key];
        return pick?.kind === 'new' && pick.code.trim() ? [pick.code.trim().toUpperCase()] : [];
      }),
    );
    const twin = codes.find((code, i) => codes.indexOf(code) !== i);
    if (twin) return [`SKU ${twin} is used twice in this form.`];
    return null;
  }

  async function save() {
    setError(null);
    const wrong = check();
    if (wrong) return setError(wrong[0], wrong[1]);
    if (needsKeepDiscountConfirm(f) && !window.confirm(KEEP_DISCOUNT_CONFIRM)) return;
    setSaving(true);
    try {
      const saved = await api<{ id: string }>(id ? `/sets/${id}` : '/sets', {
        method: id ? 'PUT' : 'POST',
        body: payload(),
      });
      const photoProblem = photoFile ? await uploadPhoto(saved.id, photoFile) : null;
      await Promise.all(
        [...STOCK_LISTS, ['activity'], ['suppliers'], ['sets'], ['products']].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
      if (photoProblem) {
        // The set is saved: from now on Save updates it, never adds a second one.
        setPhotoFile(null);
        if (photo.current) photo.current.value = '';
        void navigate(`/inventory/sets/${saved.id}`, { replace: true, state: { photoProblem } });
      } else void navigate('/inventory');
    } catch (e) {
      setError(e instanceof Error ? e.message : errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  // ── Screen ────────────────────────────────────────────────────────────
  const alone = f.allowPieceRemoval ? aloneRows(f.pieceRemovalRule) : [];
  const colourLabel = (c: Colour, i: number) => titleCase(c.name) || `Colour ${i + 1}`;
  const rowLabel = (c: Colour, ci: number, p: Piece) =>
    `${colourLabel(c, ci)} ${pieceName(p) || 'Piece'}`;
  const newPicks = f.colours.flatMap((c, ci) =>
    f.pieces.flatMap((p) => {
      const pick = pickOf(c, p);
      return pick?.kind === 'new' && piecesReady(p) ? [{ c, ci, p, pick }] : [];
    }),
  );

  return (
    <div className="set-form stack-lg">
      <p>
        <Link to="/inventory">← Inventory</Link>
      </p>
      <h2 className="subhead">{id ? `Edit ${initial.name}` : 'Add product — set'}</h2>
      {photoProblemOnArrival && (
        <p className="alert alert--danger" role="alert" data-testid="photo-not-saved">
          {photoNotSavedMessage(photoProblemOnArrival)}
        </p>
      )}

      <section className="card stack" aria-label="About the set">
        <h2 className="card__title">
          <span className="step-no">1</span>About the set
        </h2>
        <div className="form-grid">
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
                onAdded={(newId) => {
                  setAddingCategory(false);
                  update({ categoryId: newId });
                }}
              />
            )}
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
              placeholder="e.g. Milano Living Room Set"
              value={f.name}
              onChange={(e) => update({ name: e.target.value })}
            />
            {fieldError('name')}
          </div>
          <div className="field">
            <label htmlFor="p-supplier">Supplier (for new pieces)</label>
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
        </div>
        {category && category.attributes.length > 0 && (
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
        )}
      </section>

      <section className="card stack" aria-label="What comes in the set">
        <h2 className="card__title">
          <span className="step-no">2</span>What comes in the set?
        </h2>
        <p className="muted small">
          Add each piece the customer gets. Example: 1 Sofa, 1 Loveseat, 2 Chairs. A piece can be a
          product you already sell (same stock) or a new one.
        </p>
        {f.pieces.map((piece, index) => (
          <div className="set-box" key={piece.key}>
            <div className="set-box__head">
              <strong>Piece {index + 1}</strong>
              {!piece.setItemId && (
                <span className="row" role="radiogroup" aria-label={`Piece ${index + 1} is`}>
                  <label className="radio">
                    <input
                      type="radio"
                      checked={piece.source === 'new'}
                      onChange={() => {
                        updatePiece(piece.key, { source: 'new' });
                        chooseItem(piece.key, null);
                      }}
                    />
                    A new product
                  </label>
                  <label className="radio">
                    <input
                      type="radio"
                      checked={piece.source === 'existing'}
                      onChange={() => updatePiece(piece.key, { source: 'existing' })}
                    />
                    A product I already sell
                  </label>
                </span>
              )}
              {f.pieces.length > 1 && (
                <button
                  type="button"
                  className="btn btn--small btn--danger"
                  onClick={() => removePiece(piece.key)}
                >
                  Remove piece
                </button>
              )}
            </div>
            {piece.source === 'existing' ? (
              piece.itemId ? (
                <div className="set-box__grid">
                  <div className="field">
                    <span className="label">Product</span>
                    <span className="strong" data-testid={`piece-item-${index + 1}`}>
                      {piece.itemName}
                    </span>
                    <span className="small">
                      <Link
                        to={`/inventory/products/${piece.itemId}`}
                        target="_blank"
                        rel="noopener"
                      >
                        Edit item
                      </Link>
                      {!piece.setItemId && (
                        <>
                          {' · '}
                          <button
                            type="button"
                            className="btn btn--small"
                            onClick={() => chooseItem(piece.key, null)}
                          >
                            Choose another
                          </button>
                        </>
                      )}
                    </span>
                  </div>
                  <QuantityField
                    index={index}
                    piece={piece}
                    at={at}
                    onChange={(quantity) => updatePiece(piece.key, { quantity })}
                  />
                  <div className="field">
                    <span className="label">Price if sold alone</span>
                    <span className="num">
                      {priceRange(
                        (piece.colours ?? []).filter((c) => c.isActive).map((c) => c.price),
                      )}
                    </span>
                  </div>
                  {seeCost && (
                    <div className="field">
                      <span className="label">Purchase cost</span>
                      <span className="num">
                        {priceRange(
                          (piece.colours ?? [])
                            .filter((c) => c.isActive && c.cost !== undefined)
                            .map((c) => c.cost!),
                        )}
                      </span>
                    </div>
                  )}
                  <p className="muted small form-grid__full">
                    Name, price and cost are changed on the item&apos;s own page (Edit item).
                  </p>
                </div>
              ) : (
                <ItemSearch
                  index={index}
                  fieldKey={`piece-search-${piece.key}`}
                  at={at}
                  error={fieldError(`piece-search-${piece.key}`)}
                  onChoose={(item) => chooseItem(piece.key, item)}
                />
              )
            ) : (
              <div className="set-box__grid">
                <div className="field">
                  <label>Piece name</label>
                  <input
                    aria-label={`Piece ${index + 1} name`}
                    className="input"
                    placeholder="e.g. Sofa"
                    {...at(`piece-name-${piece.key}`)}
                    value={piece.name}
                    onChange={(e) => updatePiece(piece.key, { name: e.target.value })}
                  />
                  {fieldError(`piece-name-${piece.key}`)}
                </div>
                <QuantityField
                  index={index}
                  piece={piece}
                  at={at}
                  onChange={(quantity) => updatePiece(piece.key, { quantity })}
                />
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
            )}
          </div>
        ))}
        <button
          type="button"
          className="btn btn--small"
          onClick={() => setF((s) => ({ ...s, pieces: [...s.pieces, newPiece()] }))}
        >
          Add piece
        </button>
      </section>

      <section className="card stack" aria-label="Set price">
        <h2 className="card__title">
          <span className="step-no">3</span>Set price
        </h2>
        {f.colours.length > 1 && (
          <p className="muted small">Each colour has its own set price (before GST).</p>
        )}
        {f.colours.map((c, ci) => {
          const figures = figuresOf(c);
          const label =
            f.colours.length > 1
              ? `Set price — ${colourLabel(c, ci)} (before GST)`
              : 'Price for the full set (before GST)';
          return (
            <div className="stack" key={c.key}>
              <div className="set-price">
                <div className="field">
                  <label>{label}</label>
                  <input
                    aria-label={label}
                    className="input num"
                    inputMode="decimal"
                    {...at(`set-price-${c.key}`)}
                    value={c.setPrice}
                    onChange={(e) => updateColour(c.key, { setPrice: amt(e.target.value) })}
                  />
                  {fieldError(`set-price-${c.key}`)}
                </div>
              </div>
              {!isAmount(c.setPrice) ? (
                <p className="muted set-saving">
                  Type the set price to see what the customer saves.
                </p>
              ) : !figures ? (
                <p className="muted set-saving">Enter each piece&apos;s price to see the saving.</p>
              ) : (
                <>
                  {figures.savings.isNegative() ? (
                    <p className="field__error set-saving" role="status">
                      Set price is higher than buying pieces separately (
                      {formatMoney(figures.individualTotal)}).
                    </p>
                  ) : (
                    <p className="set-summary" data-testid={ci ? `set-saving-${ci}` : 'set-saving'}>
                      Bought one by one: {formatMoney(figures.individualTotal)}. Customer saves{' '}
                      {formatMoney(figures.savings)}.
                    </p>
                  )}
                  {/* Cost and profit: Owner / SEE_COST_PROFIT only (CLAUDE.md rule 10). */}
                  {seeCost && (
                    <p
                      className="muted set-saving"
                      data-testid={ci ? `set-figures-${ci}` : 'set-figures'}
                    >
                      Set cost {formatMoney(figures.cost)} · Profit {formatMoney(figures.profit)} (
                      {figures.profitPct?.toFixed(1)}%)
                    </p>
                  )}
                </>
              )}
            </div>
          );
        })}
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
                  name="piece-removal-rule"
                  checked={f.pieceRemovalRule === 'INDIVIDUAL_PRICES'}
                  onChange={() => update({ pieceRemovalRule: 'INDIVIDUAL_PRICES' })}
                />
                Each piece at its own price <strong>(recommended)</strong>
              </label>
              <label className="radio">
                <input
                  type="radio"
                  name="piece-removal-rule"
                  checked={f.pieceRemovalRule === 'KEEP_SET_DISCOUNT'}
                  onChange={() => update({ pieceRemovalRule: 'KEEP_SET_DISCOUNT' })}
                />
                Give the set discount even when pieces are left out
              </label>
              {alone.length > 0 && (
                <table className="set-alone" data-testid="set-alone">
                  <caption>
                    {f.pieceRemovalRule === 'KEEP_SET_DISCOUNT'
                      ? 'A customer buying one piece alone pays (set discount given):'
                      : 'A customer buying one piece alone pays (own price):'}
                  </caption>
                  <tbody>
                    {alone.map((r) => (
                      <tr key={r.name} className={r.saving ? 'set-alone__saves' : undefined}>
                        <td>{r.label} alone</td>
                        <td className="num">{r.price}</td>
                        <td>{r.saving ? `customer saves ${r.saving}` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </fieldset>
      </section>

      <section className="card stack" aria-label="Colours and opening stock">
        <h2 className="card__title">
          <span className="step-no">4</span>Colours and opening stock
        </h2>
        <p className="muted small">
          Add each colour you sell. For a product you already sell, choose which of its colours goes
          in the set. New pieces and new colours get their opening stock here; stock of colours that
          exist is changed with “Adjust / transfer”.
        </p>
        <button type="button" className="btn btn--small" onClick={() => setShowCodes((x) => !x)}>
          Show product codes
        </button>
        {f.colours.map((c, ci) => (
          <div className="set-box" key={c.key}>
            <div className="set-box__head">
              <div className="set-colour-name">
                <input
                  aria-label={`Colour ${ci + 1}`}
                  className="input"
                  {...at(`colour-${c.key}`)}
                  value={c.name}
                  placeholder="e.g. Grey"
                  onChange={(e) => updateColour(c.key, { name: e.target.value })}
                  onBlur={() => updateColour(c.key, { name: titleCase(c.name) })}
                />
              </div>
              <label className="checkbox small">
                <input
                  type="checkbox"
                  checked={c.isActive}
                  onChange={(e) => updateColour(c.key, { isActive: e.target.checked })}
                />
                Active
              </label>
              {!c.id && f.colours.length > 1 && (
                <button
                  type="button"
                  className="btn btn--small btn--danger"
                  aria-label={`Remove ${colourLabel(c, ci)}`}
                  onClick={() => removeColour(c.key)}
                >
                  Remove
                </button>
              )}
            </div>
            <table
              className="table form-table set-stock"
              aria-label={`Stock ${colourLabel(c, ci)}`}
            >
              <thead>
                <tr>
                  <th>Piece</th>
                  <th>Colour of the piece</th>
                  {showCodes && <th>Product code</th>}
                  <th className="num">Showroom</th>
                  <th className="num">Warehouse</th>
                </tr>
              </thead>
              <tbody>
                {f.pieces.filter(piecesReady).map((p) => {
                  const pick = pickOf(c, p);
                  const label = rowLabel(c, ci, p);
                  const k = `${c.key}|${p.key}`;
                  const sku = pick?.kind === 'sku' ? colourOf(p, pick.skuId) : undefined;
                  return (
                    <tr key={p.key}>
                      <td>{pieceName(p) || 'Piece'}</td>
                      <td>
                        {p.source === 'new' ? (
                          <span className="muted small">New</span>
                        ) : (
                          <>
                            <select
                              aria-label={`Colour of ${label}`}
                              className="input"
                              {...at(`pick-${k}`)}
                              value={pick ? (pick.kind === 'new' ? 'new' : pick.skuId) : ''}
                              onChange={(e) =>
                                setPick(
                                  c.key,
                                  p.key,
                                  e.target.value === ''
                                    ? null
                                    : e.target.value === 'new'
                                      ? newColourPick(
                                          p.colours?.find((x) => x.isActive)?.price ?? '',
                                          p.colours?.find((x) => x.isActive)?.cost ?? '',
                                        )
                                      : { kind: 'sku', skuId: e.target.value },
                                )
                              }
                            >
                              <option value="">Choose…</option>
                              {(p.colours ?? [])
                                .filter(
                                  (x) =>
                                    x.isActive || (pick?.kind === 'sku' && pick.skuId === x.skuId),
                                )
                                .map((x) => (
                                  <option key={x.skuId} value={x.skuId}>
                                    {x.variant} · {x.code} · {x.available} available
                                  </option>
                                ))}
                              <option value="new">
                                + New colour{c.name.trim() ? ` “${titleCase(c.name)}”` : ''}
                              </option>
                            </select>
                            {fieldError(`pick-${k}`)}
                            {pick?.kind === 'new' && (
                              <span className="row small">
                                <input
                                  aria-label={`Price ${label}`}
                                  className="input input--small num"
                                  inputMode="decimal"
                                  placeholder="Price"
                                  {...at(`pick-price-${k}`)}
                                  value={pick.price}
                                  onChange={(e) =>
                                    updateNewPick(c.key, p.key, { price: amt(e.target.value) })
                                  }
                                />
                                {seeCost && (
                                  <input
                                    aria-label={`Purchase cost ${label}`}
                                    className="input input--small num"
                                    inputMode="decimal"
                                    placeholder="Cost"
                                    value={pick.cost}
                                    onChange={(e) =>
                                      updateNewPick(c.key, p.key, { cost: amt(e.target.value) })
                                    }
                                  />
                                )}
                                {fieldError(`pick-price-${k}`)}
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      {showCodes && (
                        <td>
                          {pick?.kind === 'new' ? (
                            <input
                              aria-label={`SKU ${label}`}
                              className="input"
                              placeholder={suggested.get(k) || 'Auto'}
                              value={pick.code}
                              onChange={(e) =>
                                updateNewPick(c.key, p.key, { code: e.target.value.toUpperCase() })
                              }
                            />
                          ) : (
                            <span>{sku?.code ?? ''}</span>
                          )}
                        </td>
                      )}
                      {pick?.kind === 'new' ? (
                        <>
                          <td className="num">
                            <input
                              aria-label={`Opening stock Showroom ${label}`}
                              className="input"
                              inputMode="numeric"
                              value={pick.openingShowroom}
                              onChange={(e) =>
                                updateNewPick(c.key, p.key, {
                                  openingShowroom: int(e.target.value),
                                })
                              }
                            />
                          </td>
                          <td className="num">
                            <input
                              aria-label={`Opening stock Warehouse ${label}`}
                              className="input"
                              inputMode="numeric"
                              value={pick.openingWarehouse}
                              onChange={(e) =>
                                updateNewPick(c.key, p.key, {
                                  openingWarehouse: int(e.target.value),
                                })
                              }
                            />
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="num" data-testid={`stock-showroom-${label}`}>
                            {sku ? sku.showroom : ''}
                          </td>
                          <td className="num" data-testid={`stock-warehouse-${label}`}>
                            {sku ? sku.warehouse : ''}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
        <button type="button" className="btn btn--small" onClick={addColour}>
          Add colour
        </button>
        {f.colours.map((c, ci) => {
          const full = fullSetsOf(c);
          return full === null ? null : (
            <p className="muted small" key={c.key} data-testid={`full-sets-${ci}`}>
              You can sell {full} full sets in {colourLabel(c, ci)}.
            </p>
          );
        })}
        {id && f.colours[0] && isAmount(f.colours[0].setPrice) && (
          <p className="set-summary">
            <strong>{initial.name}</strong> · {f.pieces.length} pieces ·{' '}
            {colourLabel(f.colours[0], 0)} · set price {formatMoney(f.colours[0].setPrice)} · full
            sets in stock: {fullSetsOf(f.colours[0]) ?? 0}
          </p>
        )}
        <details className="stock-alerts">
          <summary>Stock alerts (optional)</summary>
          <p className="muted small">
            For new pieces and new colours. We warn you when this many of a piece or fewer are left
            (normally 1). Re-stock to: the Re-stock list suggests ordering up to this many (normally
            3). Colours that exist keep theirs (change them on the item&apos;s page).
          </p>
          <table className="table form-table" aria-label="Stock alerts">
            <thead>
              <tr>
                <th>Colour · piece</th>
                <th className="num">Low-stock alert</th>
                <th className="num">Re-stock to</th>
              </tr>
            </thead>
            <tbody>
              {newPicks.map(({ c, ci, p, pick }) => {
                const label = rowLabel(c, ci, p);
                const wrong = restockLevelProblem(
                  whole(pick.lowStockLevel),
                  whole(pick.restockLevel),
                );
                return (
                  <tr key={`${c.key}|${p.key}`}>
                    <td>{label}</td>
                    <td className="num">
                      <input
                        aria-label={`Low-stock alert ${label}`}
                        className="input qty-input"
                        inputMode="numeric"
                        value={pick.lowStockLevel}
                        onChange={(e) =>
                          updateNewPick(c.key, p.key, { lowStockLevel: int(e.target.value) })
                        }
                      />
                    </td>
                    <td className="num">
                      <input
                        aria-label={`Re-stock to ${label}`}
                        className="input qty-input"
                        inputMode="numeric"
                        placeholder="—"
                        value={pick.restockLevel}
                        aria-invalid={wrong ? true : undefined}
                        onChange={(e) =>
                          updateNewPick(c.key, p.key, { restockLevel: int(e.target.value) })
                        }
                      />
                      {wrong && <span className="field__error small block">{wrong}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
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

function QuantityField({
  index,
  piece,
  at,
  onChange,
}: {
  index: number;
  piece: Piece;
  at: (key: string) => object;
  onChange: (quantity: string) => void;
}) {
  return (
    <div className="field">
      <label>How many in the set</label>
      <input
        aria-label={`Piece ${index + 1} how many in the set`}
        className="input qty-input"
        inputMode="numeric"
        {...at(`piece-qty-${piece.key}`)}
        value={piece.quantity}
        onChange={(e) => onChange(int(e.target.value))}
      />
    </div>
  );
}

/** Find a product the shop already sells (GET /sets/items), to use as a piece. */
function ItemSearch({
  index,
  fieldKey,
  at,
  error,
  onChoose,
}: {
  index: number;
  fieldKey: string;
  at: (key: string) => object;
  error: ReactNode;
  onChoose: (item: FoundItem) => void;
}) {
  const [search, setSearch] = useState('');
  const found = useQuery({
    queryKey: ['sets', 'items', search.trim()],
    queryFn: () => api<FoundItem[]>(`/sets/items?search=${encodeURIComponent(search.trim())}`),
    enabled: search.trim().length >= 2,
  });
  return (
    <div className="field">
      <label>Product</label>
      <input
        type="search"
        aria-label={`Search products for piece ${index + 1}`}
        className="input"
        placeholder="Type a name or SKU"
        {...at(fieldKey)}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {error}
      {search.trim().length >= 2 && found.data && (
        <ul className="pick-list" aria-label={`Products for piece ${index + 1}`}>
          {found.data.length === 0 && <li className="muted small">No product matches.</li>}
          {found.data.map((item) => (
            <li key={item.id}>
              <button type="button" className="btn btn--small" onClick={() => onChoose(item)}>
                {item.name}
              </button>{' '}
              <span className="muted small">
                {item.category} · {item.colours.map((c) => c.variant).join(', ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
