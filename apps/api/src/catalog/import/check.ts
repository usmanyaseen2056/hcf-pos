/**
 * Check an import file row by row (no database writes). Produces:
 *  - the report for the "Check before importing" screen: every bad row with its row number and a
 *    plain reason, and every skipped row that already exists ("price and stock NOT changed");
 *  - the plan: what would be created, product by product, then set by set. A product or a set is
 *    created only when ALL of its rows are good, so a set never arrives with a piece missing.
 * Sets (the "Sets" sheet) are built from single items (calculations.md §18): a set row with the
 * set's own values, and one piece row per item SKU of each colour version.
 */
import {
  CalculationError,
  money,
  normalizeSkuCode,
  pieceDetail,
  pieceDetailProblem,
  restockLevelProblem,
  setFromPieces,
  type Discount,
  type PieceSizing,
  SKU_CODE_PATTERN,
} from '@hcf/core';
import {
  checkAttributes,
  parseDetails,
  type AttributeDefinition,
  type AttributeValues,
} from '../attributes.js';
import type { ImportFile, SheetData } from './read-file.js';
import { PRODUCT_SHEET, SET_SHEET, type ProductColumnKey, type SetColumnKey } from './template.js';

export interface ImportContext {
  categories: {
    id: string;
    name: string;
    isActive: boolean;
    usesDimensions: boolean;
    sizeOptions: string[];
    attributes: AttributeDefinition[];
  }[];
  suppliers: { id: string; name: string }[];
  products: {
    id: string;
    name: string;
    categoryId: string;
    sellAs: 'SINGLE' | 'SET';
    pieces: { id: string; name: string }[];
    variants: { id: string; name: string }[];
    skus: { code: string; variantId: string; pieceId: string }[];
  }[];
  /** Every SKU code in the shop → "Product · colour". */
  skuCodes: Map<string, string>;
  /** Every SKU code in the shop → its product, colour and price (for the "Sets" sheet). */
  skus: Map<
    string,
    {
      productId: string;
      product: string;
      colour: string;
      price: string;
      sellAs: 'SINGLE' | 'SET';
      isActive: boolean;
    }
  >;
  /** People without SEE_COST_PROFIT may not import purchase costs. */
  canSetCost: boolean;
}

export interface ImportProblem {
  sheet: string;
  row: number;
  message: string;
}

export interface PlannedSku {
  row: number;
  colour: string;
  code: string;
  price: string;
  cost: string;
  lowStockLevel: number;
  restockLevel: number;
  showroom: number;
  warehouse: number;
}

export interface PlannedProduct {
  /** Existing product that gets new colours, or null for a new product. */
  existingId: string | null;
  name: string;
  categoryId: string;
  categoryName: string;
  supplierName: string | null;
  description: string | null;
  attributes: AttributeValues;
  dimensions: string | null;
  skus: PlannedSku[];
}

/** A set to build from item SKUs (in the shop, or made by this file's "Products" sheet). */
export interface PlannedSet {
  row: number;
  name: string;
  categoryId: string;
  categoryName: string;
  description: string | null;
  attributes: AttributeValues;
  setDiscount: Discount | null;
  allowPieceRemoval: boolean;
  /** One per item (product), in the order of the rows. */
  items: { key: string; quantity: number; discount: Discount | null }[];
  /** Each colour version: its name and the SKU code of every item (by item key). */
  versions: { name: string; codes: Record<string, string> }[];
}

export interface ImportReport {
  totalRows: number;
  ready: number;
  needFixing: number;
  duplicates: number;
  problems: ImportProblem[];
  duplicateRows: { row: number; item: string; sku: string }[];
  newSuppliers: string[];
  newProducts: number;
  newSets: number;
  newColours: number;
  newSkus: number;
  openingUnits: number;
  notes: string[];
}

interface Row {
  row: number;
  get: (key: ProductColumnKey) => string;
}

const lower = (s: string) => s.trim().toLowerCase();

/** "$1,299.00" → "1299.00"; problems in plain words. */
function moneyCell(
  text: string,
  label: string,
  required: boolean,
): { value: string | null; problem?: string } {
  const clean = text.replace(/[$,\s]/g, '');
  if (clean === '')
    return required ? { value: null, problem: `${label} is empty` } : { value: null };
  if (!/^\d{1,8}(\.\d+)?$/.test(clean))
    return { value: null, problem: `${label} "${text}" is not an amount` };
  const amount = money(clean);
  if (amount.decimalPlaces() > 2)
    return { value: null, problem: `${label} ${text} has more than 2 decimals` };
  return { value: amount.toFixed(2) };
}

function quantityCell(text: string, label: string, min = 0): { value: number; problem?: string } {
  const clean = text.replace(/[,\s]/g, '');
  if (clean === '') return { value: min };
  if (!/^\d+$/.test(clean) || Number(clean) > 100_000) {
    return { value: min, problem: `${label} "${text}" must be a whole number` };
  }
  const value = Number(clean);
  if (value < min) return { value: min, problem: `${label} must be at least ${min}` };
  return { value };
}

/** "10%" → 10 % off; "20", "$20.00" → $20.00 off; empty → none. */
function discountCell(text: string, label: string): { value: Discount | null; problem?: string } {
  const t = text.replace(/\s/g, '');
  if (t === '' || /^0+(\.0+)?%?$/.test(t)) return { value: null };
  if (t.endsWith('%')) {
    const pct = moneyCell(t.slice(0, -1), label, true);
    if (pct.problem) return { value: null, problem: `${label} "${text}" is not a percentage` };
    if (money(pct.value!).greaterThan(100))
      return { value: null, problem: `${label} cannot be more than 100%` };
    return { value: { type: 'PERCENT', value: pct.value! } };
  }
  const amount = moneyCell(t, label, true);
  if (amount.problem) return { value: null, problem: `${amount.problem} (write 20.00 or 10%)` };
  return { value: { type: 'AMOUNT', value: amount.value! } };
}

/** "88x35x31" → "88 × 35 × 31 in", "queen" → "Queen"; empty or unreadable (flagged above) → null. */
function dimensionsOf(text: string, sizing: PieceSizing): string | null {
  return pieceDetail(text, sizing) ?? null;
}

const sizingOf = (c: PieceSizing | null | undefined): PieceSizing =>
  c ?? { usesDimensions: true, sizeOptions: [] };

function yesNo(text: string): boolean | null {
  const t = lower(text);
  if (t === '' || ['yes', 'y', 'true', '1'].includes(t)) return true;
  if (['no', 'n', 'false', '0'].includes(t)) return false;
  return null;
}

/** Edit distance, for "did you mean". */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      d[i]![j] = Math.min(
        d[i - 1]![j]! + 1,
        d[i]![j - 1]! + 1,
        d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return d[a.length]![b.length]!;
}

export function didYouMean(text: string, names: readonly string[]): string | null {
  const t = lower(text);
  let best: { name: string; d: number } | null = null;
  for (const name of names) {
    const n = lower(name);
    const d = n.replace(/s$/, '') === t.replace(/s$/, '') ? 0 : distance(t, n);
    if (d <= Math.max(2, Math.floor(n.length / 4)) && (!best || d < best.d)) best = { name, d };
  }
  return best?.name ?? null;
}

function rowsOf<K extends string>(sheet: SheetData): { row: number; get: (key: K) => string }[] {
  return sheet.rows.map((r) => ({
    row: r.row,
    get: (key: K) => {
      const i = sheet.columns.get(key);
      return i === undefined ? '' : (r.cells[i] ?? '');
    },
  }));
}

export function checkImport(
  file: ImportFile,
  ctx: ImportContext,
): { report: ImportReport; plan: PlannedProduct[]; sets: PlannedSet[] } {
  const problems: ImportProblem[] = [];
  const rowProblems = new Map<number, string[]>();
  const flag = (row: number, message: string) => {
    const list = rowProblems.get(row) ?? [];
    list.push(message);
    rowProblems.set(row, list);
  };
  const duplicateRows: ImportReport['duplicateRows'] = [];
  const duplicateRowNumbers = new Set<number>();
  const activeCategories = ctx.categories.filter((c) => c.isActive);

  // ── 1. Each row on its own ───────────────────────────────────────────
  const rows: Row[] = rowsOf<ProductColumnKey>(file.products);
  const fileCodes = new Map<string, number>();
  for (const r of rows) {
    const product = r.get('product');
    if (!product) flag(r.row, 'Product name is empty');
    if (product.length > 120) flag(r.row, 'Product name is longer than 120 characters');
    const categoryText = r.get('category');
    if (!categoryText) flag(r.row, 'Category is empty');
    else if (!activeCategories.some((c) => lower(c.name) === lower(categoryText))) {
      const hint = didYouMean(
        categoryText,
        activeCategories.map((c) => c.name),
      );
      flag(
        r.row,
        `Category “${categoryText}” unknown${hint ? ` — did you mean “${hint}”?` : ' — add it in Settings → Categories first'}`,
      );
    }
    if (!r.get('colour')) flag(r.row, 'Colour / finish is empty');
    const price = moneyCell(r.get('price'), 'Selling price', true);
    if (price.problem) flag(r.row, price.problem);
    else if (price.value && !money(price.value).greaterThan(0))
      flag(r.row, 'Selling price must be more than 0');
    const cost = moneyCell(r.get('cost'), 'Purchase cost', false);
    if (cost.problem) flag(r.row, cost.problem);
    if (cost.value && !ctx.canSetCost)
      flag(
        r.row,
        'Only people who may see purchase cost can import it — leave Purchase cost empty',
      );
    if (cost.value && price.value && money(cost.value).greaterThan(price.value)) {
      flag(r.row, 'Cost is higher than selling price');
    }
    for (const [key, label] of [
      ['stockShowroom', 'Opening stock Showroom'],
      ['stockWarehouse', 'Opening stock Warehouse'],
      ['lowStock', 'Low-stock alert'],
      ['restockTo', 'Re-stock to'],
    ] as const) {
      const q = quantityCell(r.get(key), label);
      if (q.problem) flag(r.row, q.problem);
    }
    const levels = restockLevelProblem(
      quantityCell(r.get('lowStock'), '').value,
      quantityCell(r.get('restockTo'), '').value,
    );
    if (levels) flag(r.row, levels);
    const skuText = r.get('sku');
    if (skuText) {
      const code = normalizeSkuCode(skuText);
      if (!SKU_CODE_PATTERN.test(code))
        flag(r.row, `SKU "${skuText}" may only use letters, digits and dashes (2–40)`);
      const earlier = fileCodes.get(code);
      if (earlier !== undefined) flag(r.row, `SKU ${code} is also used on row ${earlier}`);
      else fileCodes.set(code, r.row);
    }
    {
      // W × D × H, or the category's size (Beds).
      const cat = ctx.categories.find((c) => lower(c.name) === lower(r.get('category')));
      const sizing = sizingOf(cat);
      if (r.get('dimensions') && pieceDetail(r.get('dimensions'), sizing) === undefined)
        flag(r.row, pieceDetailProblem(r.get('dimensions'), sizing));
    }
    if (r.get('colour').length > 80) flag(r.row, 'Colour / finish is longer than 80 characters');
  }

  // ── 2. Group rows into products ──────────────────────────────────────
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    if (!r.get('product') || !r.get('category')) continue;
    const key = `${lower(r.get('product'))}|${lower(r.get('category'))}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  // The same product name under two categories is almost always a typo.
  const byName = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.get('product')) continue;
    const set = byName.get(lower(r.get('product'))) ?? new Set();
    set.add(lower(r.get('category')));
    byName.set(lower(r.get('product')), set);
  }

  const plan: PlannedProduct[] = [];
  const newSuppliers = new Map<string, string>();

  for (const groupRows of groups.values()) {
    const first = groupRows[0]!;
    const name = first.get('product').trim();
    const category = activeCategories.find((c) => lower(c.name) === lower(first.get('category')));
    const groupProblems: { row: number; message: string }[] = [];
    const groupFlag = (row: number, message: string) => groupProblems.push({ row, message });

    if ((byName.get(lower(name))?.size ?? 0) > 1) {
      groupFlag(
        first.row,
        `"${name}" appears with different categories — use one category per product`,
      );
    }
    // Product-level values: from the first row that has them; other rows must agree or be empty.
    const productValue = (key: 'supplier' | 'description' | 'details') => {
      let value = '';
      let from = 0;
      for (const r of groupRows) {
        const v = r.get(key);
        if (!v) continue;
        if (!value) {
          value = v;
          from = r.row;
        } else if (lower(v) !== lower(value)) {
          const label = {
            supplier: 'Supplier',
            description: 'Description',
            details: 'Details',
          }[key];
          groupFlag(r.row, `${label} differs from row ${from} of the same product`);
        }
      }
      return value;
    };
    const supplierText = productValue('supplier');
    const description = productValue('description');
    const detailsText = productValue('details');

    let attributes: AttributeValues = {};
    if (category) {
      const details = parseDetails(detailsText);
      details.problems.forEach((m) => groupFlag(first.row, m));
      const checked = checkAttributes(category.name, category.attributes, details.values);
      checked.problems.forEach((m) => groupFlag(first.row, `Details: ${m}`));
      attributes = checked.values;
    }

    const dimensions = dimensionsOf(first.get('dimensions'), sizingOf(category));

    // A colour must be unique in the file.
    const seen = new Map<string, number>();
    for (const r of groupRows) {
      const k = lower(r.get('colour'));
      const earlier = seen.get(k);
      if (earlier !== undefined) groupFlag(r.row, `Same colour as row ${earlier}`);
      else seen.set(k, r.row);
    }

    // Already in the shop?
    const existing = category
      ? ctx.products.find((p) => p.categoryId === category.id && lower(p.name) === lower(name))
      : undefined;
    const keep: Row[] = [];
    for (const r of groupRows) {
      if (!existing) {
        keep.push(r);
        continue;
      }
      const variant = existing.variants.find((v) => lower(v.name) === lower(r.get('colour')));
      const sku = variant ? existing.skus.find((s) => s.variantId === variant.id) : undefined;
      if (sku) {
        duplicateRows.push({
          row: r.row,
          item: `${existing.name} · ${r.get('colour')}`,
          sku: sku.code,
        });
        duplicateRowNumbers.add(r.row);
        continue;
      }
      if (existing.sellAs === 'SET')
        groupFlag(r.row, `"${existing.name}" already exists as a set — use another name`);
      keep.push(r);
    }

    // SKU codes already used in the shop by something else.
    for (const r of keep) {
      if (!r.get('sku')) continue;
      const code = normalizeSkuCode(r.get('sku'));
      const owner = ctx.skuCodes.get(code);
      if (owner) groupFlag(r.row, `SKU ${code} already used (${owner})`);
    }

    // ── Decide: the whole product, or nothing of it ────────────────────
    for (const p of groupProblems) flag(p.row, p.message);
    const bad = keep.filter((r) => rowProblems.has(r.row));
    if (bad.length || !category) {
      const firstBad = bad[0]?.row ?? first.row;
      for (const r of keep) {
        if (!rowProblems.has(r.row)) {
          flag(r.row, `Not imported: row ${firstBad} of the same product needs fixing`);
        }
      }
      continue;
    }
    if (keep.length === 0) continue; // everything already exists

    let supplierName: string | null = null;
    if (supplierText && !existing) {
      const known = ctx.suppliers.find((s) => lower(s.name) === lower(supplierText));
      supplierName = known?.name ?? supplierText.trim().slice(0, 120);
      if (!known && !newSuppliers.has(lower(supplierText)))
        newSuppliers.set(lower(supplierText), supplierName);
    }
    plan.push({
      existingId: existing?.id ?? null,
      name,
      categoryId: category.id,
      categoryName: category.name,
      supplierName,
      description: description || null,
      attributes,
      dimensions,
      skus: keep.map((r) => ({
        row: r.row,
        colour: r.get('colour').trim(),
        code: r.get('sku') ? normalizeSkuCode(r.get('sku')) : '',
        price: moneyCell(r.get('price'), '', true).value!,
        cost: moneyCell(r.get('cost'), '', false).value ?? '0.00',
        lowStockLevel: quantityCell(r.get('lowStock'), '').value,
        restockLevel: quantityCell(r.get('restockTo'), '').value,
        showroom: quantityCell(r.get('stockShowroom'), '').value,
        warehouse: quantityCell(r.get('stockWarehouse'), '').value,
      })),
    });
  }

  // ── 3. Sets (the "Sets" sheet) ──────────────────────────────────────
  const { sets, setProblems, setRowCount, setRowsReady, setDuplicates } = checkSets(
    file,
    ctx,
    plan,
    rows,
    rowProblems,
    duplicateRows,
  );

  const sheetName = file.products.name;
  for (const [row, messages] of [...rowProblems.entries()].sort((a, b) => a[0] - b[0])) {
    for (const message of messages) problems.push({ sheet: sheetName, row, message });
  }
  problems.push(...setProblems);

  const plannedSkus = plan.flatMap((p) => p.skus);
  const coloursAdded = plan
    .filter((p) => p.existingId)
    .reduce((t, p) => t + new Set(p.skus.map((s) => lower(s.colour))).size, 0);
  const report: ImportReport = {
    totalRows: rows.length + setRowCount,
    ready: plannedSkus.length + setRowsReady,
    needFixing:
      rows.length +
      setRowCount -
      plannedSkus.length -
      setRowsReady -
      duplicateRowNumbers.size -
      setDuplicates,
    duplicates: duplicateRowNumbers.size + setDuplicates,
    problems,
    duplicateRows,
    newSuppliers: [...newSuppliers.values()],
    newProducts: plan.filter((p) => !p.existingId).length,
    newSets: sets.length,
    newColours: coloursAdded,
    newSkus: plannedSkus.length,
    openingUnits: plannedSkus.reduce((t, s) => t + s.showroom + s.warehouse, 0),
    notes: [
      ...file.notes,
      ...(rows.length === 0 ? [`The "${PRODUCT_SHEET}" sheet has no products yet.`] : []),
    ],
  };
  return { report, plan, sets };
}

/**
 * The "Sets" sheet. Rows are grouped by set name: one set row (SKU empty) and the piece rows.
 * A piece's SKU is a single item in the shop, or one typed on a good row of the "Products" sheet.
 */
function checkSets(
  file: ImportFile,
  ctx: ImportContext,
  plan: PlannedProduct[],
  productRows: Row[],
  productProblems: Map<number, string[]>,
  duplicateRows: ImportReport['duplicateRows'],
) {
  const setProblems: ImportProblem[] = [];
  const sets: PlannedSet[] = [];
  if (!file.sets) return { sets, setProblems, setRowCount: 0, setRowsReady: 0, setDuplicates: 0 };
  const rows = rowsOf<SetColumnKey>(file.sets);
  const rowProblems = new Map<number, string[]>();
  const flag = (row: number, message: string) =>
    rowProblems.set(row, [...(rowProblems.get(row) ?? []), message]);
  const activeCategories = ctx.categories.filter((c) => c.isActive);
  let setRowsReady = 0;
  let setDuplicates = 0;

  /** A SKU code → its item (key, name, colour, price), or why it cannot be used. */
  const itemOf = (code: string) => {
    const planned = plan.find((p) => p.skus.some((s) => s.code === code));
    if (planned) {
      const sku = planned.skus.find((s) => s.code === code)!;
      return {
        item: {
          key: planned.existingId ?? `new:${lower(planned.name)}|${planned.categoryId}`,
          name: planned.name,
          colour: sku.colour,
          price: sku.price,
        },
      };
    }
    const inShop = ctx.skus.get(code);
    if (inShop) {
      if (inShop.sellAs !== 'SINGLE')
        return { problem: `SKU ${code} belongs to a set, not to a single item` };
      if (!inShop.isActive)
        return { problem: `SKU ${code} (${inShop.product}) is not for sale any more` };
      return {
        item: {
          key: inShop.productId,
          name: inShop.product,
          colour: inShop.colour,
          price: inShop.price,
        },
      };
    }
    const onSheet = productRows.find(
      (r) => r.get('sku') && normalizeSkuCode(r.get('sku')) === code,
    );
    if (onSheet && productProblems.has(onSheet.row))
      return {
        problem: `SKU ${code} is on row ${onSheet.row} of "${PRODUCT_SHEET}", which needs fixing`,
      };
    return {
      problem: `SKU ${code} not found — not in the app and not typed on the "${PRODUCT_SHEET}" sheet`,
    };
  };

  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    if (!r.get('set').trim()) {
      flag(r.row, 'Set name is empty');
      continue;
    }
    const key = lower(r.get('set'));
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }

  for (const groupRows of groups.values()) {
    const name = groupRows[0]!.get('set').trim();
    const head = groupRows.filter((r) => !r.get('sku'));
    const pieceRows = groupRows.filter((r) => r.get('sku'));
    const problemsBefore = new Set(rowProblems.keys());
    const groupFlag = flag;
    if (name.length > 120) groupFlag(groupRows[0]!.row, 'Set name is longer than 120 characters');
    if (head.length === 0) {
      groupFlag(
        groupRows[0]!.row,
        `"${name}" has no set row — add one row with the set name and Category and an empty SKU`,
      );
    }
    for (const extra of head.slice(1))
      groupFlag(extra.row, `Second set row for "${name}" (row ${head[0]!.row} is the set row)`);
    const setRow = head[0];
    let category: (typeof activeCategories)[number] | undefined;
    let setDiscount: Discount | null = null;
    let allowPieceRemoval = true;
    let attributes: AttributeValues = {};
    if (setRow) {
      const text = setRow.get('category');
      category = activeCategories.find((c) => lower(c.name) === lower(text));
      if (!text) groupFlag(setRow.row, 'Category is empty');
      else if (!category) {
        const hint = didYouMean(
          text,
          activeCategories.map((c) => c.name),
        );
        groupFlag(
          setRow.row,
          `Category “${text}” unknown${hint ? ` — did you mean “${hint}”?` : ' — add it in Settings → Categories first'}`,
        );
      }
      const d = discountCell(setRow.get('setDiscount'), 'Set discount');
      if (d.problem) groupFlag(setRow.row, d.problem);
      setDiscount = d.value;
      const yes = yesNo(setRow.get('piecesLeftOut'));
      if (yes === null)
        groupFlag(
          setRow.row,
          `Pieces may be left out "${setRow.get('piecesLeftOut')}" must be Yes or No`,
        );
      allowPieceRemoval = yes ?? true;
      if (category) {
        const details = parseDetails(setRow.get('details'));
        details.problems.forEach((m) => groupFlag(setRow.row, m));
        const checked = checkAttributes(category.name, category.attributes, details.values);
        checked.problems.forEach((m) => groupFlag(setRow.row, `Details: ${m}`));
        attributes = checked.values;
      }
    }
    for (const r of pieceRows)
      for (const [key, label] of [
        ['category', 'Category'],
        ['setDiscount', 'Set discount'],
        ['description', 'Description'],
        ['details', 'Details'],
      ] as const)
        if (r.get(key))
          groupFlag(r.row, `${label} belongs on the set row (the row with an empty SKU)`);
    if (setRow && pieceRows.length === 0)
      groupFlag(setRow.row, `"${name}" has no pieces — add one row per piece with its SKU`);

    // Already in the shop: skipped, like an existing product.
    const existing = category
      ? ctx.products.find((p) => p.categoryId === category.id && lower(p.name) === lower(name))
      : undefined;
    if (existing) {
      for (const r of groupRows) {
        duplicateRows.push({ row: r.row, item: `Set ${existing.name}`, sku: r.get('sku') || '—' });
      }
      setDuplicates += groupRows.length;
      continue;
    }

    // Pieces: their SKU, how many and the piece discount; grouped by colour version.
    const items: PlannedSet['items'] = [];
    const versions = new Map<
      string,
      { name: string; codes: Record<string, string>; row: number }
    >();
    for (const r of pieceRows) {
      const code = normalizeSkuCode(r.get('sku'));
      const found = itemOf(code);
      const q = quantityCell(r.get('quantity'), 'Qty in set', 1);
      if (q.problem) groupFlag(r.row, q.problem);
      const d = discountCell(r.get('pieceDiscount'), 'Piece discount');
      if (d.problem) groupFlag(r.row, d.problem);
      if (!found.item) {
        groupFlag(r.row, found.problem);
        continue;
      }
      const item = found.item;
      const known = items.find((x) => x.key === item.key);
      const same = (a: Discount | null, b: Discount | null) =>
        (!a && !b) || (!!a && !!b && a.type === b.type && money(a.value).equals(b.value));
      if (!known) items.push({ key: item.key, quantity: q.value, discount: d.value });
      else {
        if (known.quantity !== q.value)
          groupFlag(r.row, `Qty in set of ${item.name} differs between colour versions`);
        if (!same(known.discount, d.value))
          groupFlag(r.row, `Piece discount of ${item.name} differs between colour versions`);
      }
      const versionName = r.get('colourVersion').trim() || item.colour;
      const v = versions.get(lower(versionName)) ?? { name: versionName, codes: {}, row: r.row };
      if (v.codes[item.key])
        groupFlag(r.row, `${item.name} is twice in colour version ${versionName}`);
      v.codes[item.key] = code;
      versions.set(lower(versionName), v);
    }
    for (const v of versions.values()) {
      const missing = items.filter((i) => !v.codes[i.key]);
      if (missing.length)
        groupFlag(
          v.row,
          `Colour version ${v.name} is missing ${missing.length} piece${missing.length > 1 ? 's' : ''} (every colour version needs every piece)`,
        );
      // The discounts must leave a price (calculations.md §18).
      try {
        setFromPieces({
          pieces: items.map((i) => {
            const code = v.codes[i.key];
            const price = code ? (itemOf(code).item?.price ?? '0') : '0';
            return { price, quantity: i.quantity, discount: i.discount };
          }),
          setDiscount,
        });
      } catch (e) {
        if (!(e instanceof CalculationError)) throw e;
        groupFlag(v.row, `Colour version ${v.name}: ${e.message}`);
      }
    }

    const bad = groupRows.some((r) => rowProblems.has(r.row) && !problemsBefore.has(r.row));
    if (bad || !setRow || !category) {
      const firstBad = groupRows.find((r) => rowProblems.has(r.row))?.row ?? groupRows[0]!.row;
      for (const r of groupRows)
        if (!rowProblems.has(r.row))
          flag(r.row, `Not imported: row ${firstBad} of the same set needs fixing`);
      continue;
    }
    setRowsReady += groupRows.length;
    sets.push({
      row: setRow.row,
      name,
      categoryId: category.id,
      categoryName: category.name,
      description: setRow.get('description').trim() || null,
      attributes,
      setDiscount,
      allowPieceRemoval,
      items,
      versions: [...versions.values()].map(({ name: n, codes }) => ({ name: n, codes })),
    });
  }

  for (const [row, messages] of [...rowProblems.entries()].sort((a, b) => a[0] - b[0]))
    for (const message of messages) setProblems.push({ sheet: SET_SHEET, row, message });
  return { sets, setProblems, setRowCount: rows.length, setRowsReady, setDuplicates };
}
