import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';

export type PoStatus =
  'DRAFT' | 'SENT' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CLOSED' | 'CANCELLED';

export interface OrderSummary {
  id: string;
  number: number;
  label: string;
  supplier: string;
  supplierId: string;
  date: string | null;
  expectedAt: string | null;
  status: PoStatus;
  statusLabel: string;
  subtotal: string;
  total: string;
  ordered: number;
  received: number;
}

export interface OrderLine {
  id: string;
  skuId: string;
  code: string;
  item: string;
  variant: string;
  quantity: number;
  receivedQty: number;
  unitCost: string;
  lineTotal: string;
  forComponentId: string | null;
  specialOrder: { invoiceId: string; invoiceNumber: number; customer: string } | null;
}

export interface OrderDetail {
  id: string;
  number: number;
  label: string;
  supplier: { id: string; name: string; email: string | null; phone: string | null };
  status: PoStatus;
  statusLabel: string;
  orderedAt: string | null;
  expectedAt: string | null;
  notes: string | null;
  createdBy: string;
  editable: boolean;
  canReceive: boolean;
  gstPct: string;
  subtotal: string;
  gst: string;
  total: string;
  lines: OrderLine[];
  receipts: {
    id: string;
    label: string;
    at: string;
    location: string;
    receivedBy: string;
    good: number;
    damaged: number;
    amount: string;
    bills: string[];
  }[];
}

export interface OrderItem {
  skuId: string;
  code: string;
  item: string;
  variant: string;
  unitCost: string;
  quantity?: number;
}

export interface SpecialOrderChoice {
  componentId: string;
  invoiceNumber: number;
  customer: string;
  quantity: number;
}

export interface SupplierRow {
  id: string;
  name: string;
  notes: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  gstNumber: string | null;
  isActive: boolean;
  balance: string;
  unpaidBills: number;
  openOrders: number;
  paidThisMonth: string;
}

/** Company name first, contact person second: "Westwood Furniture Ltd. — Raj Patel". */
export const supplierLabel = (s: { name: string; contactName?: string | null }) =>
  s.contactName ? `${s.name} — ${s.contactName}` : s.name;

export interface SupplierList {
  suppliers: SupplierRow[];
  totals: { weOwe: string; unpaidBills: number; paidThisMonth: string; openOrders: number };
}

export interface Ledger {
  supplier: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    isActive: boolean;
  };
  entries: {
    date: string;
    kind: 'BILL' | 'PAYMENT' | 'RETURN';
    id: string;
    document: string;
    bill: string | null;
    paid: string | null;
    balance: string;
    void?: boolean;
  }[];
  balance: string;
  unusedCredit: string;
  bills: {
    id: string;
    supplierBillNo: string;
    billDate: string;
    dueDate: string | null;
    po: string | null;
    subtotal: string;
    taxTotal: string;
    total: string;
    paid: string;
    credited: string;
    open: string;
    status: 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'VOID';
  }[];
  openBills: { id: string; supplierBillNo: string; billDate: string; open: string }[];
}

export interface ReceiptToBill {
  id: string;
  label: string;
  po: string | null;
  date: string;
  subtotal: string;
  taxTotal: string;
  total: string;
}

export interface Returnable {
  skuId: string;
  code: string;
  item: string;
  variant: string;
  locationId: string;
  location: string;
  unitCost: string;
  condition: 'DAMAGED' | 'SELLABLE';
  quantity: number;
}

export interface SupplierPaymentRow {
  id: string;
  date: string;
  supplier: string;
  supplierId: string;
  method: string;
  reference: string | null;
  amount: string;
  bills: string[];
  by: string;
}

export interface SupplierReturnRow {
  id: string;
  label: string;
  date: string;
  supplier: string;
  items: string[];
  subtotal: string;
  taxTotal: string;
  credit: string;
  appliedTo: string[];
  note: string | null;
  by: string;
}

/** Everything that changes when goods, bills or payments move. */
export const PURCHASING_LISTS = [['purchasing'], ['inventory'], ['locations']] as const;

export const useOrders = (status?: string) =>
  useQuery({
    queryKey: ['purchasing', 'orders', status ?? 'all'],
    queryFn: () => api<OrderSummary[]>(`/purchasing/orders${status ? `?status=${status}` : ''}`),
  });

export const useOrder = (id: string | undefined) =>
  useQuery({
    queryKey: ['purchasing', 'order', id],
    queryFn: () => api<OrderDetail>(`/purchasing/orders/${id}`),
    enabled: !!id,
  });

export const useSuppliers = (search = '') =>
  useQuery({
    queryKey: ['purchasing', 'suppliers', search],
    queryFn: () =>
      api<SupplierList>(
        `/purchasing/suppliers${search ? `?search=${encodeURIComponent(search)}` : ''}`,
      ),
  });

export const useLedger = (id: string | null) =>
  useQuery({
    queryKey: ['purchasing', 'ledger', id],
    queryFn: () => api<Ledger>(`/purchasing/suppliers/${id}/ledger`),
    enabled: !!id,
  });

export const useItems = (supplierId: string, search: string) =>
  useQuery({
    queryKey: ['purchasing', 'items', supplierId, search],
    queryFn: () =>
      api<OrderItem[]>(
        `/purchasing/items?supplierId=${supplierId}&search=${encodeURIComponent(search)}`,
      ),
    enabled: !!supplierId,
  });

export interface SupplierPaymentHistory {
  payments: {
    id: string;
    date: string;
    method: string;
    reference: string | null;
    amount: string;
    bills: string[];
    by: string;
  }[];
  totalPaid: string;
}

export interface SupplierFileRow {
  id: string;
  fileName: string;
  note: string | null;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy: string;
  isActive: boolean;
  deactivatedAt: string | null;
  deactivatedBy: string | null;
}

/** The supplier's files (list of goods, price lists…), newest first, deactivated last. */
export const useSupplierFiles = (supplierId: string) =>
  useQuery({
    queryKey: ['purchasing', 'files', supplierId],
    queryFn: () => api<SupplierFileRow[]>(`/purchasing/suppliers/${supplierId}/files`),
  });

/** Every payment to one supplier, with the total paid (supplier page). */
export const usePaymentsTo = (supplierId: string) =>
  useQuery({
    queryKey: ['purchasing', 'payments', supplierId],
    queryFn: () => api<SupplierPaymentHistory>(`/purchasing/suppliers/${supplierId}/payments`),
  });

export const useSupplierPayments = () =>
  useQuery({
    queryKey: ['purchasing', 'payments'],
    queryFn: () => api<SupplierPaymentRow[]>('/purchasing/payments'),
  });

export const useSupplierReturns = () =>
  useQuery({
    queryKey: ['purchasing', 'returns'],
    queryFn: () => api<SupplierReturnRow[]>('/purchasing/returns'),
  });

export const useGstPct = () =>
  useQuery({
    queryKey: ['purchasing', 'gst'],
    queryFn: () => api<{ gstPct: string }>('/purchasing/gst'),
    staleTime: 60 * 60 * 1000,
  });

export function openOrderPdf(id: string) {
  window.open(`/api/purchasing/orders/${id}/pdf`, '_blank', 'noopener');
}

export const STATUS_PILL: Record<PoStatus, string> = {
  DRAFT: 'pill--muted',
  SENT: 'pill--info',
  PARTIALLY_RECEIVED: 'pill--warn',
  RECEIVED: 'pill--ok',
  CLOSED: 'pill--muted',
  CANCELLED: 'pill--muted',
};

export const BILL_STATUS: Record<
  Ledger['bills'][number]['status'],
  { label: string; pill: string }
> = {
  OPEN: { label: 'Unpaid', pill: 'pill--danger' },
  PARTIALLY_PAID: { label: 'Partly paid', pill: 'pill--warn' },
  PAID: { label: 'Paid', pill: 'pill--ok' },
  VOID: { label: 'Void', pill: 'pill--muted' },
};
