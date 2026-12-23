import { useQuery, type QueryKey } from '@tanstack/react-query';
import { api } from '../api/client';

export type StockState = 'ok' | 'low' | 'out';
export type Filter = 'all' | 'low' | 'out' | 'damaged' | 'inactive';

export interface SkuStock {
  skuId: string;
  code: string;
  piece: string;
  pieceId: string;
  price: string;
  /** Only with SEE_COST_PROFIT. */
  cost?: string;
  lowStockLevel: number;
  restockLevel: number;
  setNeed: number;
  /** The active sets this SKU is a piece of. */
  inSets: { setId: string; set: string; variant: string; quantity: number }[];
  isActive: boolean;
  /** For sale at each location. */
  showroom: number;
  warehouse: number;
  /** Damaged at each location: there, never for sale. */
  showroomDamaged: number;
  warehouseDamaged: number;
  damaged: number;
  reserved: number;
  available: number;
  state: StockState;
}

export interface InventoryRow {
  productId: string;
  variantId: string;
  product: string;
  variant: string;
  category: string;
  supplier: string | null;
  hasPhoto: boolean;
  sellAs: 'SINGLE' | 'SET';
  contents: string | null;
  active: boolean;
  /** Sets: listed because a piece matched the search or filter: shown opened on its pieces. */
  openPieces?: boolean;
  skus: SkuStock[];
  showroom: number;
  warehouse: number;
  reserved: number;
  available: number;
  damaged: number;
  state: StockState;
  /** Sets only: the pieces (items) of this colour version and their stock. */
  pieces: SetPieceStock[];
  /** Single: the item's price. Set: the set price, fixed when the set was saved. */
  price: string;
  /** Sets: what the pieces add up to now, when an item's price changed since the set was saved. */
  piecesNow: string | null;
  /** Only with SEE_COST_PROFIT. */
  cost?: string;
  allowPieceRemoval: boolean;
  pieceRemovalRule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES';
}

export interface SetPieceStock {
  setItemId: string;
  itemId: string;
  name: string;
  skuId: string;
  code: string;
  variant: string;
  quantity: number;
  priceInSet: string;
  price: string;
  /** Only with SEE_COST_PROFIT. */
  cost?: string;
  lowStockLevel: number;
  isActive: boolean;
  /** The item is sold only in its sets: it has no row of its own, only this one. */
  onlyInSet: boolean;
  /** Units for sale there; damaged ones apart. */
  showroom: number;
  warehouse: number;
  showroomDamaged: number;
  warehouseDamaged: number;
  damaged: number;
  reserved: number;
  available: number;
  state: StockState;
}

export interface InventoryList {
  rows: InventoryRow[];
  /** More than 1,000 products: only the first 1,000 (A–Z) are listed; search finds the others. */
  limited?: boolean;
}

export interface InventorySummary {
  products: number;
  variants: number;
  /** Rows the "Low stock" button shows (sets included). */
  lowStock: number;
  /** Rows the "Out of stock" button shows. */
  outOfStock: number;
  damaged: number;
  /** Damaged units the Owner has not decided on yet ("return to supplier" is decided). */
  damagedUndecided: number;
  stockValue?: string;
}

export interface Category {
  id: string;
  name: string;
  isActive: boolean;
  /** Pieces have W × D × H (true), or a size from sizeOptions (false, e.g. Beds). */
  usesDimensions: boolean;
  sizeOptions: string[];
  products: number;
  attributes: {
    id: string;
    name: string;
    type: 'TEXT' | 'NUMBER' | 'SELECT';
    unit: string | null;
    options: string[];
    /** Must be filled in on every product of the category. */
    isRequired: boolean;
  }[];
}

/**
 * Every list that shows stock or products. After any stock or product change all of them are read
 * again, so no screen ever needs a reload.
 */
export const STOCK_LISTS: QueryKey[] = [['inventory'], ['products'], ['reports'], ['dashboard']];

export type RestockReason = 'out' | 'low' | 'blocks-set';

export interface RestockLine {
  skuId: string;
  code: string;
  productId: string;
  product: string;
  variant: string;
  piece: string | null;
  supplier: string | null;
  showroom: number;
  warehouse: number;
  damaged: number;
  reserved: number;
  available: number;
  lowStockLevel: number;
  restockLevel: number;
  target: number;
  soldLast30Days: number;
  onOrder: number;
  suggested: number;
  reasons: RestockReason[];
  blocked: string[];
  /** Only with SEE_COST_PROFIT. */
  lastCost?: string;
}

export interface RestockList {
  asOf: string;
  count: number;
  groups: { supplier: string | null; lines: RestockLine[] }[];
}

export const useRestock = () =>
  useQuery({
    queryKey: ['inventory', 'restock'],
    queryFn: () => api<RestockList>('/inventory/restock'),
  });

export const useInventory = (search: string, filter: Filter) =>
  useQuery({
    queryKey: ['inventory', 'list', search, filter],
    queryFn: () =>
      api<InventoryList>(`/inventory?search=${encodeURIComponent(search)}&filter=${filter}`),
    placeholderData: (previous) => previous,
  });

/** The cards above the list — once per screen, not on every search. */
export const useInventorySummary = () =>
  useQuery({
    queryKey: ['inventory', 'summary'],
    queryFn: () => api<InventorySummary>('/inventory/summary'),
  });

export const useCategories = () =>
  useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/categories') });

export const useSuppliers = () =>
  useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api<{ id: string; name: string }[]>('/suppliers'),
  });

export const useTaxCategories = () =>
  useQuery({
    queryKey: ['tax-categories'],
    queryFn: () => api<{ id: string; name: string; isTaxable: boolean }[]>('/tax-categories'),
  });

export const useLocations = () =>
  useQuery({
    queryKey: ['locations'],
    queryFn: () => api<{ id: string; name: string }[]>('/inventory/locations'),
    staleTime: Infinity,
  });

export const useStockApprovers = () =>
  useQuery({
    queryKey: ['approvers', 'STOCK_MANAGE'],
    queryFn: () =>
      api<{ id: string; fullName: string; role: string }[]>(
        '/approvals/approvers?for=STOCK_MANAGE',
      ),
  });

export function itemLabel(row: { product: string; variant: string }) {
  return `${row.product} · ${row.variant}`;
}
