import { keepPreviousData, useQuery, type QueryKey } from '@tanstack/react-query';
import { api } from '../api/client';

export type Discount = { type: 'PERCENT' | 'AMOUNT'; value: string } | null;
export type Fulfilment = 'DELIVERY' | 'PICKUP';

export type CartLine =
  | {
      kind: 'ITEM';
      skuId: string;
      quantity: number;
      discount: Discount;
      /**
       * Client 2026-12-28: "$ off each" — the amount off one unit. Kept only in the cart: what is
       * sent (and stored) is an Amount discount of this × quantity (calculations §1).
       */
      discountEach?: string | null;
      fulfilment: Fulfilment;
      /** The line's note, printed under it (owner 2026-12-23). */
      note?: string | null;
    }
  | {
      kind: 'SET';
      /** The set's colour version. */
      variantId: string;
      /** Pieces (set items) left out. */
      removedSetItemIds: string[];
      /** Pieces taken in fewer units than the set has (3 of 4 chairs). */
      setItemQuantities: { setItemId: string; quantity: number }[];
      quantity: number;
      discount: Discount;
      discountEach?: string | null;
      fulfilment: Fulfilment;
      note?: string | null;
    }
  /** A service: no stock, no discount; the price may be negative for "Price adjustment". */
  | {
      kind: 'SERVICE';
      serviceId: string;
      price: string;
      note: string | null;
      quantity: number;
      discount: null;
      fulfilment: Fulfilment;
    };

export interface Cart {
  customerId: string | null;
  lines: CartLine[];
  billDiscount: Discount;
  deliveryCharge: string;
}

export interface PricedLine {
  index: number;
  kind: 'ITEM' | 'SET' | 'SERVICE';
  description: string;
  detail: string;
  quantity: number;
  unitPrice: string;
  lineGross: string;
  discount: Discount;
  discountAmount: string;
  billShare: string;
  lineTotal: string;
  fulfilment: Fulfilment;
  /** Sets with pieces left out: how the price was worked out (calculations §18). */
  priceNote?: string | null;
  /** A set with pieces left out that keeps the set discount: the discount still given. */
  setDiscountKept?: string | null;
  /** The line's own note. */
  note?: string | null;
  components: {
    skuId: string;
    code: string;
    pieceName: string;
    quantity: number;
    allocatedAmount: string;
  }[];
  available: number;
  enoughStock: boolean;
  check: {
    result: 'ok' | 'needsPin' | 'blocked';
    reasons: ('BELOW_PROFIT_FLOOR' | 'OVER_DISCOUNT_LIMIT' | 'PRICE_TAKEN_OFF')[];
  };
  owner?: { cost: string; profit: string; marginPct: string | null; lowestAllowedPrice: string };
}

export interface PricedCart {
  lines: PricedLine[];
  billDiscountAmount: string;
  totals: {
    itemsTotal: string;
    discountTotal: string;
    deliveryCharge: string;
    subtotal: string;
    /** What GST is charged on (less than the subtotal when a service has no GST). */
    taxableBase: string;
    taxRatePct: string;
    taxTotal: string;
    total: string;
  };
  needsApproval: boolean;
  /** Below the minimum profit and Settings say only the Owner may approve it. */
  ownerApprovalOnly: boolean;
  problems: string[];
  priceKey: string;
  owner?: { profit: string; marginPct: string | null; minProfitPct: string };
}

/** A piece of a set: an item (single product) in the set's colour version. */
export interface CatalogPiece {
  setItemId: string;
  name: string;
  variant: string;
  quantity: number;
  /** One unit's price in the set (normal price − piece discount, fixed when the set was saved). */
  priceInSet: string;
  /** The item's normal price now. */
  price: string;
  skuId: string;
  code: string;
  available: number;
}

export type CatalogTile =
  | {
      kind: 'ITEM';
      key: string;
      skuId: string;
      productId: string;
      name: string;
      variant: string;
      code: string;
      category: string;
      hasPhoto: boolean;
      price: string;
      available: number;
      /** A piece sold only in its set: no tile unless its exact name or SKU is searched. */
      onlyInSet?: boolean;
      cost?: string;
    }
  | {
      kind: 'SET';
      key: string;
      variantId: string;
      productId: string;
      name: string;
      variant: string;
      category: string;
      hasPhoto: boolean;
      price: string;
      available: number;
      allowPieceRemoval: boolean;
      pieceRemovalRule: 'KEEP_SET_DISCOUNT' | 'INDIVIDUAL_PRICES';
      /** The overall set discount: pieces total − set price. */
      setDiscount: string;
      pieces: CatalogPiece[];
      cost?: string;
    };

export interface Address {
  id?: string;
  label: string;
  line1: string;
  line2: string | null;
  city: string;
  province: string;
  postalCode: string;
  isDefault: boolean;
  text?: string;
}

export interface CustomerSummary {
  id: string;
  name: string;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  type: 'WALK_IN' | 'REGULAR' | 'CREDIT';
  creditLimit: string | null;
  isActive: boolean;
  addresses: Address[];
}

export interface CustomerProfile extends CustomerSummary {
  marketingConsent: boolean;
  notes: string | null;
  since: string;
  balanceOwed: string;
  openInvoices: number;
  storeCredit: string;
  totalPurchases: string;
  history: {
    at: string;
    kind: 'INVOICE' | 'PAYMENT' | 'ESTIMATE' | 'QUOTATION';
    id: string;
    label: string;
    amount: string;
    status: string;
  }[];
}

export interface InvoiceDetail {
  id: string;
  number: number;
  issuedAt: string;
  /** "2027-01-07" — printed as "Payment Due" (client 2026-12-12). */
  paymentDueDate?: string;
  /** "Note on invoice" typed at checkout (client 2026-12-20). */
  invoiceNote?: string | null;
  status: 'ISSUED' | 'PARTIALLY_FULFILLED' | 'COMPLETED' | 'CANCELLED';
  servedBy: string;
  workstation: string | null;
  notes: string | null;
  quotation: { id: string; label: string } | null;
  customer: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    type: CustomerSummary['type'];
    addresses: { id: string; isDefault: boolean; text: string }[];
  };
  lines: {
    lineNo: number;
    kind: 'ITEM' | 'SET' | 'SERVICE';
    description: string;
    /** The line's note (and "No GST" for a service without GST). */
    note?: string | null;
    quantity: number;
    unitPrice: string;
    discountAmount: string;
    discountLabel: string | null;
    lineTotal: string;
    fulfilment: Fulfilment | null;
    approvedBy: string | null;
    components: {
      id: string;
      pieceName: string;
      code: string;
      colour: string;
      quantity: number;
      deliveredQty: number;
      returnedQty: number;
      /** Not delivered, cancelled on a credit note (client 2026-12-28). */
      cancelledQty: number;
      allocatedAmount: string;
    }[];
  }[];
  totals: {
    itemsTotal: string;
    discountTotal: string;
    deliveryCharge: string;
    subtotal: string;
    taxRatePct: string;
    taxTotal: string;
    total: string;
    amountPaid: string;
    amountCredited: string;
    balance: string;
    pending: string;
  };
  payments: {
    id: string;
    receipt: string;
    at: string;
    method: string;
    /** CARD, ETRANSFER, CASH, STORE_CREDIT or FINANCE. */
    methodCode: string;
    financeCompany: string | null;
    amount: string;
    applied: string | null;
    reference: string | null;
    status: 'CONFIRMED' | 'PENDING_VERIFICATION' | 'VOID';
    cashRounding: string;
    receivedBy: string;
  }[];
  creditNotes: { id: string; label: string; reason: string; total: string; at: string }[];
  deliveries: {
    id: string;
    label: string;
    type: Fulfilment;
    status: string;
    statusLabel: string;
    date: string | null;
    window: string | null;
    address: string | null;
    deliveryPerson: string | null;
    driverPay: string | null;
    items: number;
  }[];
  expenses: { id: string; category: string; amount: string; note: string | null }[];
  history: {
    at: string;
    action: string;
    by: string | null;
    workstation: string | null;
    /** Who approved it with their PIN (cancellations, returns …). */
    approvedBy: string | null;
    details: unknown;
  }[];
  refunds: { at: string; method: string; amount: string; creditNote: string | null }[];
  canCancel: boolean;
  /** Some pieces are not delivered yet: "Cancel some pieces" (client 2026-12-28). */
  canCancelPieces: boolean;
  /** Where the money paid goes when the order is cancelled (worked out by the server). */
  cancelRefund: CancelSplit | null;
  /** Edit order (client 2026-12-29): something of the whole order is still to come. */
  canEditOrder: boolean;
  /** The order's invoices and edits, when it was edited (owner 2026-12-29). */
  orderHistory: OrderHistory | null;
  /** §25: revised N times by Edit order (0 = as issued), when, and every version. */
  revisionNo: number;
  revisedAt: string | null;
  revisions: InvoiceRevisionRow[];
}

export interface InvoiceRevisionRow {
  revisionNo: number;
  at: string;
  total: string;
  superseded: boolean;
  /** The revision that replaced this version: print at /documents/invoice-version/<id>.pdf. */
  documentId: string | null;
  reason: string | null;
  changes: string[];
  by: string | null;
  approvedBy: string | null;
}

export interface OrderHistory {
  orderInvoiceId: string;
  editedTimes: number;
  entries: {
    invoiceId: string | null;
    number: number | null;
    at: string;
    total: string | null;
    changes: string[];
    creditNotes: string[];
    latest: boolean;
    current: boolean;
  }[];
}

type CartDiscount = { type: 'PERCENT' | 'AMOUNT'; value: string } | null;

/** GET /invoices/:id/edit-order: the order's pieces (client 2026-12-29, calculations §23). */
export interface EditOrderOptions {
  startedFrom: { id: string; number: number };
  orderInvoiceId: string;
  customer: { id: string; name: string };
  invoices: { id: string; number: number }[];
  /** §25: times revised so far, the total now and what was paid (and credited). */
  revisionNo: number;
  subtotal: string;
  taxTotal: string;
  taxRatePct: string;
  total: string;
  paid: string;
  lines: {
    invoiceId: string;
    invoiceNumber: number;
    lineId: string;
    kind: 'ITEM' | 'SET' | 'SERVICE';
    description: string;
    colour: string | null;
    code: string | null;
    quantity: number;
    unitPrice: string;
    discount: CartDiscount;
    lineTotal: string;
    fulfilment: 'DELIVERY' | 'PICKUP' | null;
    note: string | null;
    pieces: {
      componentId: string;
      pieceName: string;
      code: string;
      colour: string;
      quantity: number;
      deliveredQty: number;
      cancelledQty: number;
      returnedQty: number;
      open: number;
      outForDelivery: number;
      onDelivery: string[];
    }[];
    editable: boolean;
    locked: string | null;
  }[];
  fulfilment: 'DELIVERY' | 'PICKUP';
  newItemsDelivery: string | null;
  financeSale: boolean;
  canEdit: boolean;
  history: OrderHistory | null;
}

/** POST /invoices/:id/edit-order/preview. */
export interface EditOrderPreview {
  /** §25: the revision this makes; the invoice keeps its number. */
  revisionNo: number;
  changes: string[];
  before: { subtotal: string; taxTotal: string; total: string };
  after: {
    itemsTotal: string;
    discountTotal: string;
    deliveryCharge: string;
    subtotal: string;
    taxTotal: string;
    total: string;
  };
  difference: string;
  lines: {
    lineId: string;
    description: string;
    detail: string;
    quantity: number;
    unitPrice: string;
    discountAmount: string;
    lineTotal: string;
    status: 'new' | 'changed' | 'same';
  }[];
  removed: { description: string; quantity: number; lineTotal: string }[];
  problems: string[];
  needsApproval: boolean;
  ownerApprovalOnly: boolean;
  paid: string;
  toPay: string;
  back: string;
  refunds: {
    method: string;
    label: string;
    amount: string;
    cashRounding: string;
    refund: string;
  }[];
  storeCredit: string;
  financeSale: boolean;
  ownerChoiceMatters: boolean;
  refundOwnerNeeded?: boolean;
}

/** POST /invoices/:id/edit-order: the invoice revised in place (§25). */
export interface EditOrderSaved {
  revisionId: string;
  revisionNo: number;
  invoice: { id: string; number: number };
  total: string;
  toPay: string;
  back: string;
}

/** GET /invoices/:id/cancel-pieces: the pieces that can be cancelled (client 2026-12-28). */
export interface CancelPiecesOptions {
  balance: string;
  deliveryCharge: string;
  financeSale: boolean;
  pieces: {
    componentId: string;
    description: string;
    colour: string;
    code: string;
    quantity: number;
    deliveredQty: number;
    cancelledQty: number;
    /** "On delivery DN-12 (Jan 15) — it will be removed from that delivery". */
    onDelivery: string[];
    /** Units on the truck now: they cannot be cancelled. */
    outForDelivery: number;
    cancellable: number;
    allocatedAmount: string;
    purchaseOrder: string | null;
  }[];
}

/** POST /invoices/:id/cancel-pieces/preview: the credit note and where the money goes (§22). */
export interface CancelPiecesPreview {
  lines: { componentId: string; description: string; quantity: number; amount: string }[];
  deliveryOffered: boolean;
  deliveryRefund: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  toBalance: string;
  back: string;
  newBalance: string;
  financeSale: boolean;
  refunds: {
    method: string;
    label: string;
    amount: string;
    cashRounding: string;
    refund: string;
  }[];
  storeCredit: string;
}

export interface CancelSplit {
  refunds: {
    method: string;
    label: string;
    paid: string;
    cashRounding: string;
    refund: string;
  }[];
  storeCredit: string;
}

/** The Deliveries box on the Dashboard. */
export interface DeliveryBoard {
  today: string;
  /** Today's deliveries and pickups not delivered yet. */
  toGo: number;
  tomorrow: number;
  /** Sales still to hand over with no date booked. */
  notScheduled: number;
  late: DeliveryRow[];
  todays: DeliveryRow[];
}

export interface DeliveryRow {
  id: string;
  number: number;
  label: string;
  type: Fulfilment;
  status: 'SCHEDULED' | 'OUT_FOR_DELIVERY' | 'DONE' | 'FAILED' | 'CANCELLED';
  statusLabel: string;
  date: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  invoiceId: string;
  invoiceNumber: number;
  customer: string;
  phone: string | null;
  address: string | null;
  instructions: string | null;
  deliveryPerson: { id: string; name: string; kind: 'IN_HOUSE' | 'COMPANY' } | null;
  driverPay: string | null;
  fromLocationId: string;
  balanceDue: string;
  /** Other invoices of the same edited order with pieces on this delivery (owner 2026-12-29). */
  alsoInvoices?: { invoiceId: string; invoiceNumber: number; balanceDue: string }[];
  items: { componentId: string; quantity: number; name: string; code: string }[];
  doneAt: string | null;
  receivedByName: string | null;
}

/** Everything a sale changes: re-read after a sale, payment, delivery or cancellation. */
export const SALE_LISTS: QueryKey[] = [
  ['invoices'],
  ['invoice'],
  ['customers'],
  ['customer'],
  ['deliveries'],
  ['inventory'],
  ['sales'],
  ['dashboard'],
  ['expenses'],
  ['activity'],
  ['quotation'],
  ['estimate'],
  ['email'],
];

const plain = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Whether a sale-screen tile matches the search (product, colour or SKU). A piece sold only in its
 * set (owner 2026-12-22) shows only for its exact SKU, its exact name, or its exact piece name ("Ria
 * Dining Set — Chair" for "chair"), so the set dialog's "search for it by name or SKU" works.
 */
export function tileMatches(t: CatalogTile, search: string) {
  const q = plain(search);
  if (t.kind === 'ITEM' && t.onlyInSet) {
    if (!q) return false;
    const pieceName = t.name.includes(' — ') ? t.name.slice(t.name.indexOf(' — ') + 3) : t.name;
    return [t.code, t.name, pieceName].some((x) => plain(x) === q);
  }
  if (!q) return true;
  return plain(
    [t.name, t.variant, t.kind === 'ITEM' ? t.code : t.pieces.map((x) => x.code).join(' ')].join(
      ' ',
    ),
  ).includes(q);
}

export const useCatalog = () =>
  useQuery({ queryKey: ['sales', 'catalog'], queryFn: () => api<CatalogTile[]>('/sales/catalog') });

export const usePrice = (cart: Cart) =>
  useQuery({
    queryKey: ['sales', 'price', JSON.stringify(cart)],
    queryFn: () => api<PricedCart>('/sales/price', { method: 'POST', body: cart }),
    enabled: cart.lines.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });

/** `withAddresses`: the Customers page also finds a street, city or postal code. */
export const useCustomers = (search: string, withAddresses = false) =>
  useQuery({
    queryKey: ['customers', search, withAddresses],
    queryFn: () =>
      api<CustomerSummary[]>(
        `/customers?search=${encodeURIComponent(search)}${withAddresses ? '&address=1' : ''}`,
      ),
    placeholderData: keepPreviousData,
  });

export const useCustomer = (id: string | null) =>
  useQuery({
    queryKey: ['customer', id],
    queryFn: () => api<CustomerProfile>(`/customers/${id}`),
    enabled: !!id,
  });

export const useInvoice = (id: string) =>
  useQuery({ queryKey: ['invoice', id], queryFn: () => api<InvoiceDetail>(`/invoices/${id}`) });

export const useApprovers = (ownerOnly = false, permission: 'EDIT_ORDER' | null = null) =>
  useQuery({
    queryKey: ['approvers', permission ?? 'APPROVE_DISCOUNT', ownerOnly],
    queryFn: () =>
      api<{ id: string; fullName: string; role: string }[]>(
        `/approvals/approvers?${[
          permission ? `for=${permission}` : '',
          ownerOnly ? 'ownerOnly=1' : '',
        ]
          .filter(Boolean)
          .join('&')}`,
      ),
  });

export interface EstimateDetail {
  id: string;
  label: string;
  issuedAt: string;
  status: string;
  preparedBy: string;
  notes: string | null;
  customer: { id: string; name: string; phone: string | null; email: string | null } | null;
  lines: { description: string; quantity: number; estUnitPrice: string; estAmount: string }[];
  totals: { subtotal: string; taxTotal: string; total: string };
  quotation: { id: string; label: string } | null;
  invoice: { id: string; label: string } | null;
  /** The sale screen's cart, when the estimate was made there. */
  cart: Omit<Cart, 'customerId'> | null;
}

export const useEstimate = (id: string | null) =>
  useQuery({
    queryKey: ['estimate', id],
    queryFn: () => api<EstimateDetail>(`/estimates/${id}`),
    enabled: !!id,
  });

/**
 * "Make quotation / sale from this estimate" (owner testing B2): the sale screen opens with the
 * estimate's items already in the cart, ready to change. Lines written by hand (or estimates made
 * before the cart was kept) cannot become items: they are listed for staff to add themselves.
 */
export function cartFromEstimate(e: EstimateDetail): {
  cart: Cart | null;
  addYourself: string[];
} {
  if (e.cart && e.cart.lines.length > 0)
    return { cart: { ...e.cart, customerId: e.customer?.id ?? null }, addYourself: [] };
  return {
    cart: null,
    addYourself: e.lines
      .filter((l) => l.description !== 'Delivery')
      .map((l) => `${l.quantity} × ${l.description}`),
  };
}

export const useDeliveryPeople = (enabled = true) =>
  useQuery({
    queryKey: ['deliveries', 'people'],
    queryFn: () =>
      api<
        {
          id: string;
          name: string;
          kind: 'IN_HOUSE' | 'COMPANY';
          phone: string | null;
          address: string | null;
          defaultPay: string | null;
        }[]
      >('/deliveries/people'),
    enabled,
  });

export const useEmails = (documentId: string) =>
  useQuery({
    queryKey: ['email', documentId],
    queryFn: () =>
      api<
        {
          id: string;
          to: string;
          at: string;
          status: 'QUEUED' | 'SENT' | 'FAILED';
          sentAt: string | null;
          problem: string | null;
        }[]
      >(`/email/${documentId}`),
    refetchInterval: 15_000,
  });

/** Open a printable PDF in a new tab (the browser's Print prints it on Letter). */
export function openPdf(
  kind:
    | 'invoice'
    | 'invoice-version'
    | 'refund'
    | 'receipt'
    | 'thermal'
    | 'estimate'
    | 'quotation'
    | 'delivery-note'
    | 'credit-note',
  id: string,
) {
  window.open(`/api/documents/${kind}/${id}.pdf`, '_blank', 'noopener');
}
