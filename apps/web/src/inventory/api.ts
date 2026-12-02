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
  skus: SkuStock[];
  showroom: number;
  warehouse: number;
  reserved: number;
  available: number;
  damaged: number;
  state: StockState;
  setSizes: {
    id: string;
    name: string;
    price: string;
    available: number;
    cost?: string;
  }[];
  price: string;
  priceFrom: boolean;
  cost?: string;
}

export interface InventoryList {
  rows: InventoryRow[];
  summary: {
    products: number;
    variants: number;
    lowStock: number;
    damaged: number;
    stockValue?: string;
  };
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
  onOrder: number | null;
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
