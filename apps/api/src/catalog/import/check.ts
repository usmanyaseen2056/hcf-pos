/**
 * Check an import file row by row (no database writes). Produces:
 *  - the report for the "Check before importing" screen: every bad row with its row number and a
 *    plain reason, and every skipped row that already exists ("price and stock NOT changed");
 *  - the plan: what would be created, product by product. A product is created only when ALL of
 *    its rows are good, so a set never arrives with a piece missing.
 */
import {
  money,
  normalizeSkuCode,
  pieceDetail,
  pieceDetailProblem,
  restockLevelProblem,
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
import {
  PRODUCT_SHEET,
  SET_SIZE_SHEET,
  type ProductColumnKey,
  type SetSizeColumnKey,
} from './template.js';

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
  piece: string;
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
  sellAs: 'SINGLE' | 'SET';
  attributes: AttributeValues;
  pieces: { name: string; dimensions: string | null; sellSeparately: boolean; qtyInSet: number }[];
  setSizes: { name: string; price: string; components: { piece: string; quantity: number }[] }[];
  skus: PlannedSku[];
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
): { report: ImportReport; plan: PlannedProduct[] } {
  const problems: ImportProblem[] = [];
  const rowProblems = new Map<number, string[]>();
  const flag = (row: number, message: string) => {
    const list = rowProblems.get(row) ?? [];
    list.push(message);
    rowProblems.set(row, list);
  };
  const sizeProblems: ImportProblem[] = [];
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
    const sellAs = lower(r.get('sellAs'));
    if (!['single', 'single item', 'set'].includes(sellAs)) {
      flag(
        r.row,
        r.get('sellAs')
          ? `Sell as "${r.get('sellAs')}" must be Single or Set`
          : 'Sell as is empty (Single or Set)',
      );
    }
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
    const isSet = sellAs === 'set';
    if (isSet && !r.get('piece')) flag(r.row, 'Piece is empty (sets need Sofa, Chair …)');
    if (!isSet && sellAs !== '') {
      if (r.get('piece') && lower(r.get('piece')) !== lower(product))
        flag(r.row, 'Piece is only for sets — leave it empty');
      if (r.get('qtyInSet')) flag(r.row, 'Qty in set is only for sets — leave it empty');
      if (r.get('setPrice')) flag(r.row, 'Set price is only for sets — leave it empty');
    }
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
    if (isSet) {
      const sp = moneyCell(r.get('setPrice'), 'Set price', false);
      if (sp.problem) flag(r.row, sp.problem);
      const q = quantityCell(r.get('qtyInSet'), 'Qty in set', 1);
      if (q.problem) flag(r.row, q.problem);
      if (yesNo(r.get('sellSeparately')) === null)
        flag(r.row, `Sell piece separately "${r.get('sellSeparately')}" must be Yes or No`);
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
    if (r.get('piece').length > 80) flag(r.row, 'Piece is longer than 80 characters');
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

  const sizeRows = file.setSizes ? rowsOf<SetSizeColumnKey>(file.setSizes) : [];
  const sizesFor = (name: string) =>
    sizeRows.filter((s) => lower(s.get('product')) === lower(name));
  const usedSizeRows = new Set<number>();

  const plan: PlannedProduct[] = [];
  const newSuppliers = new Map<string, string>();

  for (const groupRows of groups.values()) {
    const first = groupRows[0]!;
    const name = first.get('product').trim();
    const category = activeCategories.find((c) => lower(c.name) === lower(first.get('category')));
    const isSet = lower(first.get('sellAs')) === 'set';
    const groupProblems: { row: number; message: string }[] = [];
    const groupFlag = (row: number, message: string) => groupProblems.push({ row, message });

    if ((byName.get(lower(name))?.size ?? 0) > 1) {
      groupFlag(
        first.row,
        `"${name}" appears with different categories — use one category per product`,
      );
    }
    // Product-level values: from the first row that has them; other rows must agree or be empty.
    const productValue = (key: 'sellAs' | 'supplier' | 'description' | 'details') => {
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
            sellAs: 'Sell as',
            supplier: 'Supplier',
            description: 'Description',
            details: 'Details',
          }[key];
          groupFlag(r.row, `${label} differs from row ${from} of the same product`);
        }
      }
      return value;
    };
    productValue('sellAs');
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

    // Pieces (sets) — the same piece must have the same quantity, size and "sell separately".
    const pieces: PlannedProduct['pieces'] = [];
    if (isSet) {
      for (const r of groupRows) {
        const pieceName = r.get('piece').trim();
        if (!pieceName) continue;
        const qty = quantityCell(r.get('qtyInSet'), 'Qty in set', 1).value;
        const sep = yesNo(r.get('sellSeparately')) ?? true;
        const dims = dimensionsOf(r.get('dimensions'), sizingOf(category));
        const known = pieces.find((p) => lower(p.name) === lower(pieceName));
        if (!known)
          pieces.push({ name: pieceName, dimensions: dims, sellSeparately: sep, qtyInSet: qty });
        else {
          if (known.qtyInSet !== qty)
            groupFlag(r.row, `Qty in set of ${pieceName} differs between colours`);
          if (known.sellSeparately !== sep)
            groupFlag(r.row, `Sell piece separately of ${pieceName} differs between colours`);
          if (!known.dimensions && dims) known.dimensions = dims;
        }
      }
    } else {
      pieces.push({
        name,
        dimensions: dimensionsOf(first.get('dimensions'), sizingOf(category)),
        sellSeparately: true,
        qtyInSet: 1,
      });
    }

    // Colour × piece must be unique in the file.
    const seen = new Map<string, number>();
    for (const r of groupRows) {
      const k = `${lower(r.get('colour'))}|${isSet ? lower(r.get('piece')) : ''}`;
      const earlier = seen.get(k);
      if (earlier !== undefined) {
        groupFlag(r.row, `Same ${isSet ? 'colour and piece' : 'colour'} as row ${earlier}`);
      } else seen.set(k, r.row);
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
      const piece = isSet
        ? existing.pieces.find((p) => lower(p.name) === lower(r.get('piece')))
        : existing.pieces[0];
      const sku =
        variant && piece
          ? existing.skus.find((s) => s.variantId === variant.id && s.pieceId === piece.id)
          : undefined;
      if (sku) {
        duplicateRows.push({
          row: r.row,
          item: `${existing.name} · ${r.get('colour')}${isSet ? ` · ${r.get('piece')}` : ''}`,
          sku: sku.code,
        });
        duplicateRowNumbers.add(r.row);
        continue;
      }
      if (existing.sellAs !== (isSet ? 'SET' : 'SINGLE')) {
        groupFlag(
          r.row,
          `"${existing.name}" already exists as a ${existing.sellAs === 'SET' ? 'set' : 'single item'}`,
        );
      } else if (isSet && !piece) {
        groupFlag(
          r.row,
          `"${existing.name}" already exists without a piece called "${r.get('piece')}" — add pieces on the product screen`,
        );
      }
      keep.push(r);
    }

    // SKU codes already used in the shop by something else.
    for (const r of keep) {
      if (!r.get('sku')) continue;
      const code = normalizeSkuCode(r.get('sku'));
      const owner = ctx.skuCodes.get(code);
      if (owner) groupFlag(r.row, `SKU ${code} already used (${owner})`);
    }

    // Every colour of a set must have every piece.
    if (isSet && keep.length) {
      const allPieces = existing ? existing.pieces.map((p) => p.name) : pieces.map((p) => p.name);
      const colours = new Map<string, Row[]>();
      for (const r of keep)
        colours.set(lower(r.get('colour')), [...(colours.get(lower(r.get('colour'))) ?? []), r]);
      for (const colourRows of colours.values()) {
        const have = new Set(colourRows.map((r) => lower(r.get('piece'))));
        const missing = allPieces.filter((p) => !have.has(lower(p)));
        if (missing.length) {
          groupFlag(
            colourRows[0]!.row,
            `Colour ${colourRows[0]!.get('colour')} is missing ${missing.join(', ')} (every colour needs every piece)`,
          );
        }
      }
    }

    // Set sizes: one "Full set" from Set price, or the rows on the Set sizes sheet.
    const setSizes: PlannedProduct['setSizes'] = [];
    if (isSet && !existing) {
      const listed = sizesFor(name);
      const setPrices = [
        ...new Set(
          groupRows
            .map((r) => moneyCell(r.get('setPrice'), 'Set price', false).value)
            .filter(Boolean),
        ),
      ];
      if (listed.length && setPrices.length) {
        groupFlag(
          first.row,
          `Set price is given here and on the "${SET_SIZE_SHEET}" sheet — use one of them`,
        );
      } else if (listed.length) {
        for (const s of listed) {
          usedSizeRows.add(s.row);
          const sizeFlag = (message: string) => {
            sizeProblems.push({ sheet: SET_SIZE_SHEET, row: s.row, message });
            groupFlag(first.row, `See row ${s.row} of the "${SET_SIZE_SHEET}" sheet`);
          };
          const price = moneyCell(s.get('setPrice'), 'Set price', true);
          if (price.problem) sizeFlag(price.problem);
          if (!s.get('size')) sizeFlag('Set size is empty');
          const components: { piece: string; quantity: number }[] = [];
          for (const part of s.get('pieces').split(/[,;]/)) {
            if (!part.trim()) continue;
            const m = /^(.*?)\s*(?:[×x*]\s*(\d+))?\s*$/i.exec(part.trim());
            const pieceName = m?.[1]?.trim() ?? '';
            const qty = m?.[2] ? Number(m[2]) : 1;
            const piece = pieces.find((p) => lower(p.name) === lower(pieceName));
            if (!piece) sizeFlag(`"${pieceName}" is not a piece of ${name}`);
            else if (qty < 1) sizeFlag(`Quantity of ${pieceName} must be at least 1`);
            else components.push({ piece: piece.name, quantity: qty });
          }
          if (components.length === 0)
            sizeFlag('Pieces is empty, e.g. "Dining table × 1, Dining chair × 4"');
          if (price.value && s.get('size'))
            setSizes.push({ name: s.get('size'), price: price.value, components });
        }
      } else if (setPrices.length === 1) {
        setSizes.push({
          name: 'Full set',
          price: setPrices[0]!,
          components: pieces.map((p) => ({ piece: p.name, quantity: p.qtyInSet })),
        });
      } else if (setPrices.length > 1) {
        groupFlag(first.row, 'Set price differs between rows of the same set');
      } else {
        groupFlag(
          first.row,
          `Set price is empty (or list the sizes on the "${SET_SIZE_SHEET}" sheet)`,
        );
      }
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

    const pieceNameFor = (text: string) =>
      [...(existing?.pieces ?? []), ...pieces].find((p) => lower(p.name) === lower(text))?.name ??
      text;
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
      sellAs: isSet ? 'SET' : 'SINGLE',
      attributes,
      pieces,
      setSizes,
      skus: keep.map((r) => ({
        row: r.row,
        colour: r.get('colour').trim(),
        piece: isSet ? pieceNameFor(r.get('piece')) : name,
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

  // Rows on the Set sizes sheet that belong to no set in the file.
  for (const s of sizeRows) {
    if (usedSizeRows.has(s.row)) continue;
    const isKnownSet = rows.some(
      (r) =>
        lower(r.get('product')) === lower(s.get('product')) && lower(r.get('sellAs')) === 'set',
    );
    if (!isKnownSet) {
      sizeProblems.push({
        sheet: SET_SIZE_SHEET,
        row: s.row,
        message: `"${s.get('product')}" is not a set on the "${PRODUCT_SHEET}" sheet`,
      });
    }
  }

  const sheetName = file.products.name;
  for (const [row, messages] of [...rowProblems.entries()].sort((a, b) => a[0] - b[0])) {
    for (const message of messages) problems.push({ sheet: sheetName, row, message });
  }
  problems.push(...sizeProblems);

  const plannedSkus = plan.flatMap((p) => p.skus);
  const coloursAdded = plan
    .filter((p) => p.existingId)
    .reduce((t, p) => t + new Set(p.skus.map((s) => lower(s.colour))).size, 0);
  const report: ImportReport = {
    totalRows: rows.length,
    ready: plannedSkus.length,
    needFixing: rows.length - plannedSkus.length - duplicateRowNumbers.size,
    duplicates: duplicateRowNumbers.size,
    problems,
    duplicateRows,
    newSuppliers: [...newSuppliers.values()],
    newProducts: plan.filter((p) => !p.existingId).length,
    newColours: coloursAdded,
    newSkus: plannedSkus.length,
    openingUnits: plannedSkus.reduce((t, s) => t + s.showroom + s.warehouse, 0),
    notes: [
      ...file.notes,
      ...(rows.length === 0 ? [`The "${PRODUCT_SHEET}" sheet has no products yet.`] : []),
    ],
  };
  return { report, plan };
}
