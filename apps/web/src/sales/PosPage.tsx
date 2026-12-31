import { formatMoney, money, percentOf, addDays, shopDate } from '@hcf/core';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import { usePublicSettings, type Me } from '../api/session';
import { Dialog } from '../components/Dialog';
import { Thumb } from '../inventory/InventoryPage';
import { LoadState } from '../settings/common';
import {
  SALE_LISTS,
  cartFromEstimate,
  useApprovers,
  tileMatches,
  useCatalog,
  useCustomer,
  useDeliveryPeople,
  useEstimate,
  usePrice,
  type Cart,
  type CartLine,
  type CatalogTile,
  type CustomerSummary,
  type Discount,
  type EditOrderOptions,
  type EditOrderPreview,
  type PricedCart,
  type PricedLine,
} from './api';
import { AddDeliveryCompanyDialog } from './AddDeliveryCompanyDialog';
import { CustomerDialog } from './CustomerDialog';
import {
  EditOrderReview,
  EditOrderSummary,
  NO_CHANGES,
  MiniStepper,
  OrderPieces,
  orderItemCount,
  editOrderBody,
  hasChanges,
  keptOf,
  type OrderChanges,
} from './EditOrder';
import { timeWindowProblem } from './DeliveryWhenFields';
import {
  DeliveryDialog,
  monthDay,
  shortDay,
  windowLabel,
  type DeliveryDraft,
} from './DeliveryDialog';
import { SetDialog, setChoice, type Taken } from './SetDialog';
import { ServiceDialog, type ServiceLine } from './ServiceDialog';
import { amountText, moneyProblem } from '../numbers';
import { InvoiceNoteField } from './InvoiceNoteField';
import { apiCart, lineDiscountText } from './lineDiscount';
import { DUE_DAYS, PaymentDueField, dueLabel } from './PaymentDueField';
import './pos-cart.css';

const EMPTY: Cart = { customerId: null, lines: [], billDiscount: null, deliveryCharge: '0' };
const KEY = 'hcf-cart';
/** The estimate whose items were put into the cart (so they are put in once). */
const ESTIMATE_KEY = 'hcf-cart-estimate';
/** "Edit estimate" in progress (client 2026-12-12): which estimate the cart will be saved to. */
const EDIT_KEY = 'hcf-cart-edit-estimate';

interface Editing {
  id: string;
  label: string;
  validUntil: string;
}

function loadEditing(): Editing | null {
  try {
    const raw = sessionStorage.getItem(EDIT_KEY);
    return raw ? (JSON.parse(raw) as Editing) : null;
  } catch {
    return null;
  }
}

/** The sale's delivery date, time window and "Delivered by" (the charge is in the cart). */
interface DeliveryWhen {
  date: string;
  windowStart: string;
  windowEnd: string;
  deliveryPersonId: string;
}
const NO_DELIVERY: DeliveryWhen = {
  date: '',
  windowStart: '',
  windowEnd: '',
  deliveryPersonId: '',
};

/**
 * The sale in progress survives moving to another screen or a reload (this browser tab only),
 * with its delivery date, time window and "Delivered by" (owner 2026-12-23).
 */
function loadCart(key = KEY): {
  cart: Cart;
  customer: CustomerSummary | null;
  delivery: DeliveryWhen;
  order?: OrderChanges;
} {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const saved = JSON.parse(raw) as {
        cart: Cart;
        customer: CustomerSummary | null;
        delivery?: Partial<DeliveryWhen>;
        order?: OrderChanges;
      };
      return { ...saved, delivery: { ...NO_DELIVERY, ...saved.delivery } };
    }
  } catch {
    // a damaged saved cart is simply ignored
  }
  return { cart: EMPTY, customer: null, delivery: NO_DELIVERY };
}

const discountText = (d: Discount) =>
  !d ? '—' : d.type === 'PERCENT' ? `${money(d.value).toString()}%` : formatMoney(d.value);
const REASON: Record<string, string> = {
  BELOW_PROFIT_FLOOR: 'below the minimum profit',
  OVER_DISCOUNT_LIMIT: 'more discount than your limit',
  PRICE_TAKEN_OFF: 'money taken off the price',
};

/**
 * The note under a cart line about its price check: red "PIN needed …" until a PIN approves it,
 * then a quiet "Approved by …" (owner testing B4). Null when the price needs nothing.
 */
export function lineCheckNote(
  check: PricedLine['check'],
  approvedBy: string | null,
): { text: string; approved: boolean } | null {
  if (check.result === 'ok') return null;
  const reasons = check.reasons.map((r) => REASON[r]).join(', ');
  if (check.result === 'needsPin' && approvedBy)
    return { text: `Approved by ${approvedBy}`, approved: true };
  return {
    text: `${check.result === 'blocked' ? 'Not allowed: ' : 'PIN needed: '}${reasons}`,
    approved: false,
  };
}

/**
 * The sale screen fills the window (owner request B, 2026-12-08): the products and the cart scroll
 * separately, so the customer, the total and the payment buttons always stay in view. Only on wide
 * screens, where products and cart sit side by side; narrow screens keep one long page.
 */
function useFillWindow() {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      if (window.innerWidth <= 1100) return setHeight(undefined);
      const scroller = el.closest('.content') ?? document.documentElement;
      const top = el.getBoundingClientRect().top + scroller.scrollTop;
      const main = el.closest('.main');
      const bottom = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
      setHeight(Math.max(480, Math.floor(window.innerHeight - top - bottom)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return [ref, height] as const;
}

/** New Sale (docs/screens/NewSale.dc.html, NewSaleOwner.dc.html). */
/**
 * Scroll only the cart list so the whole row shows: its bottom (buttons) first, but never
 * past its top when the row is taller than the list.
 */
export function revealInBox(box: HTMLElement, row: HTMLElement): void {
  const b = box.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  let delta = 0;
  if (r.bottom > b.bottom) delta = r.bottom - b.bottom + 2;
  if (r.top - delta < b.top) delta = r.top - b.top - 2;
  if (delta !== 0) box.scrollTop += delta;
}

/** "Edit order" (client 2026-12-29): the POS with the order's pieces at the top of the cart. */
export function EditOrderPosPage({ me }: { me: Me }) {
  const { id = '' } = useParams();
  return <PosPage key={id} me={me} editOrder={id} />;
}

export function PosPage({ me, editOrder }: { me: Me; editOrder?: string }) {
  // Editing an order keeps its own cart: the sale in progress is not touched.
  const cartKey = editOrder ? `${KEY}-edit-order-${editOrder}` : KEY;
  const saved = useMemo(() => loadCart(cartKey), [cartKey]);
  const [order, setOrder] = useState<OrderChanges>(saved.order ?? NO_CHANGES);
  const orderOptions = useQuery({
    queryKey: ['edit-order', editOrder],
    queryFn: () => api<EditOrderOptions>(`/invoices/${editOrder}/edit-order`),
    enabled: !!editOrder,
  });
  const eo = orderOptions.data;
  const [orderDiscountFor, setOrderDiscountFor] = useState<
    EditOrderOptions['lines'][number] | null
  >(null);
  const [reviewing, setReviewing] = useState(false);
  /** The order line tapped (its Discount / set pieces show under it). */
  const [orderSelected, setOrderSelected] = useState<string | null>(null);
  const [cart, setCart] = useState<Cart>(saved.cart);
  const [chosen, setCustomer] = useState<CustomerSummary | null>(saved.customer);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [setTile, setSetTile] = useState<Extract<CatalogTile, { kind: 'SET' }> | null>(null);
  const [photoOf, setPhotoOf] = useState<CatalogTile | null>(null);
  const [discountFor, setDiscountFor] = useState<number | 'bill' | null>(null);
  /** "+ Add service": adding ('new') or changing the service on that cart line. */
  const [serviceFor, setServiceFor] = useState<number | 'new' | null>(null);
  /** The line whose note is being written (owner 2026-12-23: printed under the line). */
  const [noteFor, setNoteFor] = useState<number | null>(null);
  const [choosingCustomer, setChoosingCustomer] = useState(false);
  const [approval, setApproval] = useState<{ priceKey: string; token: string; by: string } | null>(
    null,
  );
  const [askPin, setAskPin] = useState(false);
  // Estimate: "valid until" (default today + 30 days, editable) — client 2026-12-11.
  const publicSettings = usePublicSettings().data;
  const timeZone = publicSettings?.timeZone;
  const [validUntil, setValidUntil] = useState<string | null>(null);
  // Invoice "Payment Due": "On receipt" unless Settings or the cashier says otherwise.
  const [paymentDue, setPaymentDue] = useState('');
  // "Note on invoice" for this bill (client 2026-12-20); empty = none.
  const [invoiceNote, setInvoiceNote] = useState('');
  const today = shopDate(new Date(), timeZone);
  const [hideProfit, setHideProfit] = useState(false);
  const [delivery, setDelivery] = useState<DeliveryWhen>(saved.delivery);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [params] = useSearchParams();
  const estimateId = params.get('estimate');
  const estimate = useEstimate(estimateId);
  // From an estimate: its items go into the cart once, then they can be changed (owner testing B2).
  const [fromEstimate, setFromEstimate] = useState<{ id: string; addYourself: string[] } | null>(
    () => {
      const done = sessionStorage.getItem(ESTIMATE_KEY);
      return done && done === estimateId ? { id: done, addYourself: [] } : null;
    },
  );
  if (estimate.data && fromEstimate?.id !== estimate.data.id) {
    const made = cartFromEstimate(estimate.data);
    setFromEstimate({ id: estimate.data.id, addYourself: made.addYourself });
    if (made.cart) setCart(made.cart);
    sessionStorage.setItem(ESTIMATE_KEY, estimate.data.id);
  }
  // "Edit estimate" (client 2026-12-12): the estimate's cart is put in once, then saved back to
  // the same E-number.
  const editId = params.get('editEstimate');
  const [editing, setEditing] = useState<Editing | null>(() => loadEditing());
  const editCart = useQuery({
    queryKey: ['quotation-cart', editId],
    queryFn: () =>
      api<{
        quotationId: string;
        label: string;
        customerId: string;
        validUntil: string;
        cart: Omit<Cart, 'customerId'>;
      }>(`/quotations/${editId}/cart`),
    enabled: !!editId && editing?.id !== editId,
    staleTime: Infinity,
  });
  if (editId && editCart.data && editing?.id !== editId) {
    const e = editCart.data;
    const next = { id: e.quotationId, label: e.label, validUntil: e.validUntil };
    setEditing(next);
    setCart({ ...e.cart, customerId: null });
    setCustomer(null);
    sessionStorage.setItem(EDIT_KEY, JSON.stringify(next));
    sessionStorage.removeItem(ESTIMATE_KEY);
  }
  const presetCustomer = useCustomer(eo ? eo.customer.id : params.get('customer'));
  // "New sale for this customer" / from an estimate: that customer until someone else is chosen.
  // Editing an order: always the order's customer.
  const customer = editOrder
    ? (presetCustomer.data ?? null)
    : (chosen ?? (params.get('customer') ? (presetCustomer.data ?? null) : null));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const catalog = useCatalog();
  const [posRef, posHeight] = useFillWindow();
  // "$ off each" (client 2026-12-28): capped with the line's last known unit price.
  const [unitKey, setUnitKey] = useState('');
  const cartWithCustomer = {
    ...apiCart(cart, unitKey ? unitKey.split('|') : []),
    customerId: customer?.id ?? null,
  };
  const priced = usePrice(cartWithCustomer);
  const pricedUnits = priced.data?.lines.map((l) => l.unitPrice).join('|') ?? '';
  // Remembered from the last pricing (React: adjusting state while rendering, no effect needed).
  if (pricedUnits && pricedUnits !== unitKey) setUnitKey(pricedUnits);
  const p = cart.lines.length ? priced.data : undefined;
  const seeCost = me.permissions.includes('SEE_COST_PROFIT');
  const showProfit = seeCost && !hideProfit;

  useEffect(() => {
    sessionStorage.setItem(
      cartKey,
      JSON.stringify({ cart, customer: chosen, delivery, ...(editOrder ? { order } : {}) }),
    );
  }, [cart, chosen, delivery, cartKey, editOrder, order]);

  const categories = useMemo(
    () => ['All', ...new Set((catalog.data ?? []).map((t) => t.category))],
    [catalog.data],
  );
  const tiles = (catalog.data ?? []).filter(
    (t) => (category === 'All' || t.category === category) && tileMatches(t, search),
  );

  const update = (patch: Partial<Cart>) => setCart((c) => ({ ...c, ...patch }));
  const setLine = (i: number, patch: Partial<CartLine>) =>
    setCart((c) => ({
      ...c,
      lines: c.lines.map((l, k) => (k === i ? ({ ...l, ...patch } as CartLine) : l)),
    }));
  // The selected cart line (approved cart design, 2026-12-22): only it shows − / +, Discount and
  // Pieces. A line just added is selected; tapping a line's name selects it.
  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const [piecesOpen, setPiecesOpen] = useState(false);
  const selected = selectedLine !== null && selectedLine < cart.lines.length ? selectedLine : null;
  const selectLine = (i: number | null) => {
    setSelectedLine(i);
    setPiecesOpen(false);
  };
  const removeLine = (i: number) => {
    const left = cart.lines.length - 1;
    update({ lines: cart.lines.filter((_, k) => k !== i) });
    if (selected === null) return;
    if (selected === i) selectLine(left > 0 ? left - 1 : null);
    else if (selected > i) setSelectedLine(selected - 1);
  };
  const addItem = (skuId: string) => {
    const plain = (l: CartLine) => l.kind === 'ITEM' && l.skuId === skuId && !l.discount && !l.note;
    const same = cart.lines.findIndex(plain);
    selectLine(same >= 0 ? same : cart.lines.length);
    setCart((c) => {
      const same = c.lines.findIndex(plain);
      if (same >= 0)
        return {
          ...c,
          lines: c.lines.map((l, k) => (k === same ? { ...l, quantity: l.quantity + 1 } : l)),
        };
      return {
        ...c,
        lines: [
          ...c.lines,
          {
            kind: 'ITEM',
            skuId,
            quantity: 1,
            discount: null,
            fulfilment: eo
              ? eo.fulfilment
              : c.lines.some((l) => l.fulfilment === 'DELIVERY')
                ? 'DELIVERY'
                : 'PICKUP',
          },
        ],
      };
    });
  };
  const clear = () => {
    setCart(EMPTY);
    setCustomer(null);
    setApproval(null);
    setDelivery(NO_DELIVERY);
    setPaymentDue('');
    setInvoiceNote('');
    setOpenField(null);
    selectLine(null);
    setEditing(null);
    sessionStorage.removeItem(EDIT_KEY);
    sessionStorage.removeItem(ESTIMATE_KEY);
    setError(null);
    setOrder(NO_CHANGES);
    sessionStorage.removeItem(cartKey);
  };
  const stopEditingOrder = () => {
    const back = eo?.startedFrom.id ?? editOrder;
    clear();
    void navigate(`/sales/invoices/${back}`);
  };
  const orderBody = eo ? editOrderBody(eo, order, cart.lines) : null;
  const orderChanged = !!orderBody && hasChanges(orderBody);
  // The live summary (client 2026-12-30): the server works out the new total as the cart changes.
  const live = useQuery({
    queryKey: ['edit-order-live', editOrder, orderBody],
    enabled: !!editOrder && orderChanged,
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: () =>
      api<EditOrderPreview>(`/invoices/${editOrder}/edit-order/preview`, {
        method: 'POST',
        body: orderBody,
      }),
  });
  const livePreview = orderChanged ? (live.data ?? null) : null;

  const token = approval && p && approval.priceKey === p.priceKey ? approval.token : null;
  const needsPin = !!p?.needsApproval && !token;
  // One delivery per sale (client request 2, docs/screens/NewSale.dc.html): one choice for the
  // whole sale, given to every line. It used to be one choice per line, so a two-item delivery
  // showed "Delivery" twice in the cart.
  const hasDelivery = cart.lines.some((l) => l.fulfilment === 'DELIVERY');
  const saleFulfilment: 'DELIVERY' | 'PICKUP' = eo
    ? eo.fulfilment
    : hasDelivery
      ? 'DELIVERY'
      : 'PICKUP';
  // "Delivered by" (owner request A): picked by whoever schedules deliveries; a new company is
  // added only with the Settings permission (the server checks it too).
  const canPickDriver = me.permissions.includes('DELIVERY_MANAGE');
  const canAddCompany = me.permissions.includes('SETTINGS_MANAGE');
  // "Delivery…" opens a pop-up; the cart changes only with "Save delivery".
  const [deliveryDraft, setDeliveryDraft] = useState<DeliveryDraft | null>(null);
  // "Payment due" / "Note on invoice": small buttons that open their field.
  const [openField, setOpenField] = useState<'due' | 'note' | null>(null);
  const people = useDeliveryPeople((hasDelivery || !!deliveryDraft) && canPickDriver);
  const [addingCompany, setAddingCompany] = useState(false);
  const chosenPerson = people.data?.find((x) => x.id === delivery.deliveryPersonId);
  const chooseFulfilment = (f: 'DELIVERY' | 'PICKUP') =>
    setCart((c) => ({
      ...c,
      lines: c.lines.map((l) => ({ ...l, fulfilment: f })),
      // A pickup has no delivery charge.
      deliveryCharge: f === 'PICKUP' ? '0' : c.deliveryCharge,
    }));
  const openDelivery = () => setDeliveryDraft({ charge: cart.deliveryCharge || '0', ...delivery });
  const saveDelivery = (d: DeliveryDraft) => {
    setCart((c) => ({
      ...c,
      lines: c.lines.map((l) => ({ ...l, fulfilment: 'DELIVERY' })),
      deliveryCharge: d.charge || '0',
    }));
    setDelivery({
      date: d.date,
      windowStart: d.windowStart,
      windowEnd: d.windowEnd,
      deliveryPersonId: d.deliveryPersonId,
    });
    setDeliveryDraft(null);
  };
  const deliverySummary = [
    delivery.date ? shortDay(delivery.date) : 'No date yet',
    delivery.date ? windowLabel(delivery.windowStart, delivery.windowEnd) : null,
    chosenPerson?.name ?? null,
  ]
    .filter(Boolean)
    .join(' · ');
  const defaultDueDays = publicSettings?.paymentDueDays ?? 0;
  const dueText = !paymentDue
    ? dueLabel(defaultDueDays)
    : (() => {
        const n = [...DUE_DAYS, defaultDueDays].find((x) => addDays(today, x) === paymentDue);
        return n === undefined ? monthDay(paymentDue) : dueLabel(n);
      })();
  const units = cart.lines.reduce((t, l) => t + l.quantity, 0);

  // The selected line is scrolled into view (a line added at the bottom of a long cart too).
  useEffect(() => {
    if (selected === null) return;
    const box = document.querySelector<HTMLElement>('.sale-cart__lines');
    const row = box?.querySelector<HTMLElement>('.cart-row--selected');
    if (!box || !row) return;
    // Owner 2026-12-28: the WHOLE row (its −/+, Discount and Note buttons too) must be in view.
    const reveal = () => revealInBox(box, row);
    const frame = requestAnimationFrame(reveal);
    // The row grows after it is selected (details, price notes): keep its bottom in view.
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal);
    watch?.observe(row);
    const stop = setTimeout(() => watch?.disconnect(), 600);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(stop);
      watch?.disconnect();
    };
    // Again once the line is priced: its stock or approval notes make it taller.
    // And when the space under the lines changes (delivery bar, Payment due or Note opened).
    // `cart.lines` and `p` change with every edit (a note, a discount): the line may grow.
  }, [selected, cart.lines, p, hasDelivery, openField, piecesOpen]);

  /** Client 2026-12-11: a sale or an estimate always has a customer (name + phone). */
  async function run(kind: 'sale' | 'estimate', estimateValidUntil?: string) {
    setError(null);
    if (!p) return;
    if (!customer) {
      setChoosingCustomer(true);
      return setError('Choose the customer first (name and phone number).');
    }
    if (needsPin) {
      // The PIN first; then press Estimate / Confirm again.
      setValidUntil(null);
      setAskPin(true);
      return;
    }
    if (kind === 'sale' && p.problems.length) return setError(p.problems.join(' '));
    const badTimes =
      kind === 'sale' && hasDelivery && delivery.date
        ? timeWindowProblem(delivery.windowStart, delivery.windowEnd)
        : null;
    if (badTimes) return setError(badTimes);
    if (kind === 'sale' && paymentDue && paymentDue < today)
      return setError('The payment due date cannot be before today.');
    setBusy(true);
    try {
      if (kind === 'sale') {
        const r = await api<{ id: string; number: number }>('/sales', {
          method: 'POST',
          body: {
            ...cartWithCustomer,
            approvalToken: token,
            estimateId,
            paymentDueDate: paymentDue || null,
            invoiceNote: invoiceNote.trim() || null,
            delivery:
              hasDelivery && (delivery.date || delivery.deliveryPersonId)
                ? {
                    date: delivery.date || null,
                    // The times count only with a date (owner, 2026-12-09).
                    windowStart: (delivery.date && delivery.windowStart) || null,
                    windowEnd: (delivery.date && delivery.windowEnd) || null,
                    deliveryPersonId: delivery.deliveryPersonId || null,
                  }
                : null,
          },
        });
        clear();
        await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
        void navigate(`/sales/invoices/${r.id}/pay`);
      } else {
        // The Estimate (client 2026-12-11): fixed price, valid until a date, E-….
        // Editing one keeps its number and sends it back to Draft (client 2026-12-12).
        const r = await api<{ id: string }>(editing ? `/quotations/${editing.id}` : '/quotations', {
          method: editing ? 'PUT' : 'POST',
          body: {
            ...cartWithCustomer,
            approvalToken: token,
            estimateId: editing ? null : estimateId,
            validUntil: estimateValidUntil ?? null,
          },
        });
        if (editing) {
          await qc.invalidateQueries({ queryKey: ['quotation', editing.id] });
          await qc.invalidateQueries({ queryKey: ['quotation-cart', editing.id] });
        }
        await qc.invalidateQueries({ queryKey: ['estimates'] });
        setValidUntil(null);
        clear();
        await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
        void navigate(`/sales/quotations/${r.id}`);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`pos${posHeight ? ' pos--fill' : ''}`}
      ref={posRef}
      style={posHeight ? { height: posHeight } : undefined}
    >
      <section className="stack pos__products">
        <p className="muted" style={{ margin: 0 }}>
          Tap a product to add it. Prices are before GST.
        </p>
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <input
            className="input"
            type="search"
            aria-label="Search product by name, SKU or color"
            placeholder="Search product by name, SKU or color"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button
            type="button"
            className="btn"
            style={{ whiteSpace: 'nowrap' }}
            data-testid="pos-add-service"
            onClick={() => setServiceFor('new')}
          >
            + Add service
          </button>
        </div>
        <div className="row filters" role="group" aria-label="Category">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              className={`btn btn--small${category === c ? ' btn--primary' : ''}`}
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
            >
              {c}
            </button>
          ))}
        </div>
        {!catalog.data ? (
          <LoadState query={catalog} />
        ) : (
          <div className="tiles tiles--products" aria-label="Products">
            {tiles.map((t) => (
              <div key={t.key} className="tile tile--product">
                {t.hasPhoto ? (
                  <button
                    type="button"
                    className="tile__photo"
                    aria-label={`Photo of ${t.name} ${t.variant}`}
                    title="See the photo full size"
                    onClick={() => setPhotoOf(t)}
                  >
                    <Thumb productId={t.productId} hasPhoto />
                  </button>
                ) : (
                  <Thumb productId={t.productId} hasPhoto={false} />
                )}
                <button
                  type="button"
                  className="tile__add"
                  aria-label={`${t.name} ${t.variant}`}
                  onClick={() => (t.kind === 'ITEM' ? addItem(t.skuId) : setSetTile(t))}
                >
                  <span className="strong">{t.name}</span>
                  <span className="muted small">
                    {t.variant}
                    {t.kind === 'SET' ? ' · Set' : ''}
                  </span>
                  <span className="tile__price">{formatMoney(t.price)}</span>
                  <span className={`small ${t.available > 0 ? 'muted' : 'field__error'}`}>
                    {t.kind === 'SET'
                      ? `${t.available} set${t.available === 1 ? '' : 's'}`
                      : `${t.available} available`}
                  </span>
                  {showProfit && t.cost !== undefined && money(t.price).greaterThan(0) && (
                    <span className="small muted">
                      Cost {formatMoney(t.cost)} ·{' '}
                      {money(t.price).minus(t.cost).dividedBy(t.price).times(100).toFixed(0)}%
                      margin
                    </span>
                  )}
                </button>
              </div>
            ))}
            {tiles.length === 0 && <p className="muted">No product matches.</p>}
          </div>
        )}
      </section>

      <aside
        className={`card cart sale-cart${editOrder ? ' sale-cart--edit' : ''}`}
        aria-label="Current sale"
      >
        <div className="sale-cart__head">
          <div className="sale-cart__title">
            <h2 className="card__title" style={{ margin: 0 }}>
              {editOrder ? `Edit invoice #${eo?.startedFrom.number ?? ''}` : 'Current sale'}
            </h2>
            {(eo ? orderItemCount(eo, order, units) : units) > 0 && (
              <span className="sale-cart__count" data-testid="cart-count">
                {eo ? orderItemCount(eo, order, units) : units}{' '}
                {(eo ? orderItemCount(eo, order, units) : units) === 1 ? 'item' : 'items'}
              </span>
            )}
            {seeCost && (
              <button
                type="button"
                className="btn btn--small"
                style={{ marginLeft: 'auto' }}
                onClick={() => setHideProfit(!hideProfit)}
              >
                {hideProfit ? 'Show profit' : 'Hide profit'}
              </button>
            )}
          </div>
          {editOrder && (
            <p className="alert alert--warn small" data-testid="pos-editing-order">
              Change items not delivered yet. The invoice keeps its number (#
              {eo?.startedFrom.number ?? ''}) and becomes a new revision.
            </p>
          )}
          {editOrder && orderOptions.isError && (
            <p className="alert alert--danger small" role="alert">
              {errorMessage(orderOptions.error)}
            </p>
          )}
          {editing && !editOrder && (
            <p className="alert alert--warn small" data-testid="pos-editing-estimate">
              Editing estimate {editing.label}. Saving keeps the number {editing.label}; it goes
              back to Draft and must be approved again.{' '}
              <button type="button" className="btn btn--small" onClick={clear}>
                Stop editing
              </button>
            </p>
          )}
          {estimateId && !editing && !editOrder && (
            <p className="alert alert--ok small" data-testid="pos-from-estimate">
              Making an estimate or sale from old estimate {estimate.data?.label ?? ''}: its items
              are in the cart and can be changed.
              {fromEstimate?.addYourself.length
                ? ` Add these yourself (written by hand on the estimate): ${fromEstimate.addYourself.join('; ')}.`
                : ''}
            </p>
          )}
          <div className="sale-cart__customer">
            <div>
              {customer ? (
                <>
                  <span className="strong" data-testid="sale-customer">
                    {customer.name}
                  </span>
                  <span className="muted small"> · {customer.phone}</span>
                </>
              ) : (
                <span
                  className={cart.lines.length ? 'sale-cart__needs' : 'muted'}
                  data-testid={cart.lines.length ? 'pos-needs-customer' : undefined}
                >
                  {/* In the box, not on a line of its own (client 2026-12-27: room for lines). */}
                  {cart.lines.length ? 'Choose the customer first' : 'No customer chosen'}
                </span>
              )}
            </div>
            {!editOrder && (
              <button
                type="button"
                className="btn btn--small"
                onClick={() => setChoosingCustomer(true)}
              >
                {customer ? 'Change / New' : 'Choose customer'}
              </button>
            )}
          </div>
        </div>

        {(cart.lines.length > 0 || !!eo) && (
          <div className="sale-cart__grid sale-cart__cols" aria-hidden="true">
            <span>Description</span>
            <span className="sale-cart__c">Qty</span>
            <span className="sale-cart__r">Price</span>
            <span className="sale-cart__r">Amount</span>
            <span />
          </div>
        )}
        <div className="cart__body sale-cart__lines" data-testid="cart-body">
          {eo && (
            <OrderPieces
              options={eo}
              changes={order}
              amounts={
                livePreview
                  ? Object.fromEntries(livePreview.lines.map((l) => [l.lineId, l.lineTotal]))
                  : null
              }
              selected={orderSelected}
              onSelect={setOrderSelected}
              onKeep={(componentId, keep) =>
                setOrder((o) => ({ ...o, keeps: { ...o.keeps, [componentId]: keep } }))
              }
              onDiscount={setOrderDiscountFor}
            />
          )}
          {/* Problems first: on a small screen they are seen without scrolling the cart. */}
          {/* Editing an order: the review checks stock and prices with the pieces taken off. */}
          {!editOrder &&
            p?.problems.map((x) => (
              <p key={x} className="alert alert--danger small" role="alert">
                {x}
              </p>
            ))}
          {!editOrder && p?.needsApproval && (
            <p className={`alert ${token ? 'alert--ok' : 'alert--danger'} small`} role="status">
              {token
                ? `Approved by ${approval?.by}.`
                : `A Manager or Owner PIN is needed: ${[...new Set(p.lines.flatMap((l) => l.check.reasons))].map((r) => REASON[r]).join(', ')}.`}{' '}
              {!token && (
                <button type="button" className="link-button" onClick={() => setAskPin(true)}>
                  Enter PIN
                </button>
              )}
            </p>
          )}
          {cart.lines.length === 0 && !editOrder && (
            <p className="muted sale-cart__empty">The sale is empty. Tap a product.</p>
          )}
          {cart.lines.length === 0 && editOrder && (
            <p className="muted small">Tap a product to add a new item to the order.</p>
          )}
          {cart.lines.map((line, i) => {
            const pl = p?.lines[i];
            const tile =
              line.kind === 'SET'
                ? catalog.data?.find(
                    (t): t is SetTile => t.kind === 'SET' && t.variantId === line.variantId,
                  )
                : undefined;
            return (
              <CartRow
                key={i}
                line={line}
                priced={pl}
                setTile={tile}
                selected={selected === i}
                onSelect={() => selectLine(i)}
                piecesOpen={selected === i && piecesOpen}
                onTogglePieces={() => setPiecesOpen(!piecesOpen)}
                canChangePieces={
                  !!tile?.allowPieceRemoval && me.permissions.includes('SET_PIECE_REMOVE')
                }
                onPieces={(taken) => {
                  if (!tile || line.kind !== 'SET') return;
                  const { price, line: next } = setChoice(tile, taken);
                  if (!price) return; // at least one piece stays
                  setLine(i, {
                    removedSetItemIds: next.kind === 'SET' ? next.removedSetItemIds : [],
                    setItemQuantities: next.kind === 'SET' ? next.setItemQuantities : [],
                  });
                }}
                showProfit={showProfit}
                approvedBy={token ? (approval?.by ?? null) : null}
                onQty={(q) => (q < 1 ? removeLine(i) : setLine(i, { quantity: q }))}
                onDiscount={() => setDiscountFor(i)}
                onService={() => setServiceFor(i)}
                onNote={() => setNoteFor(i)}
                onRemove={() => removeLine(i)}
                isNew={!!editOrder}
              />
            );
          })}
          {priced.isError && cart.lines.length > 0 && (
            <p className="alert alert--danger" role="alert">
              {errorMessage(priced.error)}
            </p>
          )}
        </div>

        {cart.lines.length > 0 && !editOrder && (
          <div className="sale-cart__options">
            {/* One row of compact buttons (owner 2026-12-23): fulfilment, bill discount, due, note. */}
            <div
              className={`sale-cart__row${editing ? ' sale-cart__row--3' : ''}`}
              role="group"
              aria-label="Fulfilment and invoice"
            >
              <button
                type="button"
                className={`sale-cart__opt${hasDelivery ? '' : ' btn--dark'}`}
                aria-pressed={!hasDelivery}
                onClick={() => chooseFulfilment('PICKUP')}
              >
                Pickup
              </button>
              <button
                type="button"
                className={`sale-cart__opt${hasDelivery ? ' btn--dark' : ''}`}
                aria-pressed={hasDelivery}
                onClick={openDelivery}
              >
                Delivery…
              </button>
              <button
                type="button"
                className="sale-cart__opt"
                aria-label={
                  cart.billDiscount
                    ? `Bill discount ${discountText(cart.billDiscount)}`
                    : 'Bill discount'
                }
                title="Discount on the whole bill"
                onClick={() => setDiscountFor('bill')}
              >
                Discount{cart.billDiscount ? ` ${discountText(cart.billDiscount)}` : ''}
              </button>
              {!editing && (
                <>
                  <button
                    type="button"
                    className="sale-cart__opt sale-cart__chip"
                    aria-haspopup="dialog"
                    title={`Payment due: ${dueText}`}
                    data-testid="pos-payment-due-button"
                    onClick={() => setOpenField('due')}
                  >
                    Due: {dueText}
                  </button>
                  {/* Never the note's text here: it is in the bar below (owner 2026-12-23). */}
                  <button
                    type="button"
                    className="sale-cart__opt sale-cart__chip"
                    aria-haspopup="dialog"
                    aria-label={invoiceNote.trim() ? 'Note on invoice (set)' : 'Note on invoice'}
                    title="Note on invoice"
                    data-testid="pos-invoice-note-button"
                    onClick={() => setOpenField('note')}
                  >
                    {invoiceNote.trim() ? 'Note ✓' : 'Note'}
                  </button>
                </>
              )}
            </div>
            {hasDelivery && (
              <button
                type="button"
                className="sale-cart__delivery"
                data-testid="delivery-summary"
                onClick={openDelivery}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M3 17h2l2-9h10l2 9h2" stroke="currentColor" strokeWidth="2" />
                  <circle cx="8" cy="19" r="2" stroke="currentColor" strokeWidth="2" />
                  <circle cx="16" cy="19" r="2" stroke="currentColor" strokeWidth="2" />
                </svg>
                <span className="sale-cart__delivery-text">{deliverySummary}</span>
                <span className="sale-cart__edit">Edit</span>
              </button>
            )}
            {!editing && invoiceNote.trim() && (
              <button
                type="button"
                className="sale-cart__delivery"
                data-testid="invoice-note-summary"
                title={invoiceNote.trim()}
                onClick={() => setOpenField('note')}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M5 4h10l4 4v12H5z" stroke="currentColor" strokeWidth="2" />
                  <path d="M8 12h8M8 16h6" stroke="currentColor" strokeWidth="2" />
                </svg>
                <span className="sale-cart__delivery-text">{invoiceNote.trim()}</span>
                <span className="sale-cart__edit">Edit</span>
              </button>
            )}
          </div>
        )}

        <div className="cart__foot sale-cart__foot">
          {cart.lines.length > 0 && p && !editOrder && (
            <Totals p={p} units={units} hasDelivery={hasDelivery} showProfit={showProfit} />
          )}
          {eo && (
            <>
              {orderChanged && live.isError && (
                <p className="alert alert--danger small" role="alert">
                  {errorMessage(live.error)}
                </p>
              )}
              <EditOrderSummary options={eo} preview={livePreview} />
            </>
          )}
          {error && (
            <p className="alert alert--danger" role="alert">
              {error}
            </p>
          )}
          {editOrder && (
            <div className="sale-cart__buttons">
              <button type="button" className="btn sale-cart__clear" onClick={stopEditingOrder}>
                Cancel edit
              </button>
              <button
                type="button"
                className="btn btn--primary sale-cart__confirm"
                data-testid="edit-order-review"
                disabled={!eo || !orderChanged || busy}
                onClick={() => {
                  setError(null);
                  setReviewing(true);
                }}
              >
                Review changes
              </button>
            </div>
          )}
          <div className="sale-cart__buttons" style={editOrder ? { display: 'none' } : undefined}>
            <button type="button" className="btn sale-cart__clear" onClick={clear}>
              Clear
            </button>
            <button
              type="button"
              className="btn sale-cart__estimate"
              data-testid="pos-estimate"
              disabled={!p || !customer || busy}
              onClick={() => {
                setError(null);
                const now = shopDate(new Date(), timeZone);
                setValidUntil(
                  editing && editing.validUntil >= now ? editing.validUntil : addDays(now, 30),
                );
              }}
            >
              {editing ? `Save estimate ${editing.label}` : 'Estimate'}
            </button>
            {!editing && (
              <button
                type="button"
                className="btn btn--primary sale-cart__confirm"
                data-testid="pos-confirm"
                disabled={!p || !customer || busy || priced.isFetching}
                onClick={() => void run('sale')}
              >
                Confirm &amp; take payment
              </button>
            )}
          </div>
        </div>
      </aside>

      {photoOf && (
        <Dialog
          title={`${photoOf.name} — ${photoOf.variant}`}
          onClose={() => setPhotoOf(null)}
          wide
        >
          <img
            className="photo-full"
            src={`/api/products/${photoOf.productId}/photo`}
            alt={`${photoOf.name} ${photoOf.variant}`}
          />
          <div className="dialog__actions">
            <button type="button" className="btn" onClick={() => setPhotoOf(null)}>
              Close
            </button>
          </div>
        </Dialog>
      )}
      {/* The delivery pop-up first: "+ Add delivery company" opens on top of it. */}
      {deliveryDraft && (
        <DeliveryDialog
          initial={{ charge: cart.deliveryCharge, ...delivery }}
          draft={deliveryDraft}
          onDraft={setDeliveryDraft}
          people={people.data ?? []}
          canPickDriver={canPickDriver}
          canAddCompany={canAddCompany}
          onAddCompany={() => setAddingCompany(true)}
          onClose={() => setDeliveryDraft(null)}
          onSave={saveDelivery}
        />
      )}
      {addingCompany && (
        <AddDeliveryCompanyDialog
          onClose={() => setAddingCompany(false)}
          onAdded={(id) => {
            if (deliveryDraft) setDeliveryDraft({ ...deliveryDraft, deliveryPersonId: id });
            else setDelivery((d) => ({ ...d, deliveryPersonId: id }));
            setAddingCompany(false);
          }}
        />
      )}
      {choosingCustomer && (
        <CustomerDialog
          onClose={() => setChoosingCustomer(false)}
          onChosen={(c) => {
            setCustomer(c);
            setChoosingCustomer(false);
            setError(null);
          }}
        />
      )}
      {setTile && (
        <SetDialog
          tile={setTile}
          canRemove={setTile.allowPieceRemoval && me.permissions.includes('SET_PIECE_REMOVE')}
          onClose={() => setSetTile(null)}
          onAdd={(line) => {
            selectLine(cart.lines.length);
            update({ lines: [...cart.lines, { ...line, fulfilment: saleFulfilment }] });
            setSetTile(null);
          }}
        />
      )}
      {serviceFor !== null && (
        <ServiceDialog
          line={
            serviceFor === 'new' ? undefined : (cart.lines[serviceFor] as ServiceLine | undefined)
          }
          onClose={() => setServiceFor(null)}
          onSave={(chosen) => {
            if (serviceFor === 'new') selectLine(cart.lines.length);
            if (serviceFor === 'new')
              update({
                lines: [
                  ...cart.lines,
                  {
                    kind: 'SERVICE',
                    ...chosen,
                    quantity: 1,
                    discount: null,
                    fulfilment: saleFulfilment,
                  },
                ],
              });
            else setLine(serviceFor, chosen);
            setServiceFor(null);
          }}
        />
      )}
      {/* "Due" and "Note" open pop-ups: nothing opens inside the cart (owner 2026-12-23). */}
      {!editing && openField === 'due' && (
        <PaymentDueDialog
          today={today}
          defaultDays={defaultDueDays}
          value={paymentDue}
          onClose={() => setOpenField(null)}
          onSave={(d) => {
            setPaymentDue(d);
            setOpenField(null);
          }}
        />
      )}
      {!editing && openField === 'note' && (
        <InvoiceNoteDialog
          value={invoiceNote}
          onClose={() => setOpenField(null)}
          onSave={(n) => {
            setInvoiceNote(n);
            setOpenField(null);
          }}
        />
      )}
      {noteFor !== null && cart.lines[noteFor] && (
        <LineNoteDialog
          name={p?.lines[noteFor]?.description ?? ''}
          value={cart.lines[noteFor]?.note ?? ''}
          onClose={() => setNoteFor(null)}
          onSave={(note) => {
            setLine(noteFor, { note });
            setNoteFor(null);
          }}
        />
      )}
      {discountFor !== null && (
        <DiscountDialog
          title={
            discountFor === 'bill'
              ? 'Bill discount'
              : `Discount — ${p?.lines[discountFor]?.description ?? ''}`
          }
          base={
            discountFor === 'bill'
              ? (p?.lines
                  .filter((l) => l.kind !== 'SERVICE')
                  .reduce(
                    (t, l) => t.plus(l.lineGross).minus(l.discountAmount).plus(l.billShare),
                    money('0'),
                  )
                  .toFixed(2) ?? '0')
              : (p?.lines[discountFor]?.lineGross ?? '0')
          }
          value={
            discountFor === 'bill' ? cart.billDiscount : (cart.lines[discountFor]?.discount ?? null)
          }
          quantity={discountFor === 'bill' ? 1 : (cart.lines[discountFor]?.quantity ?? 1)}
          each={
            discountFor === 'bill'
              ? null
              : ((cart.lines[discountFor] as { discountEach?: string | null } | undefined)
                  ?.discountEach ?? null)
          }
          onClose={() => setDiscountFor(null)}
          onSave={(d, each) => {
            if (discountFor === 'bill') update({ billDiscount: d });
            else setLine(discountFor, { discount: d, discountEach: each });
            setDiscountFor(null);
          }}
        />
      )}
      {validUntil !== null && (
        <Dialog
          title={editing ? `Save estimate ${editing.label}` : 'Save estimate'}
          onClose={() => setValidUntil(null)}
        >
          <p className="muted" style={{ marginTop: 0 }}>
            Estimate for {customer?.name ?? ''}: the prices are guaranteed until this date.
          </p>
          <div className="field">
            <label htmlFor="estimate-valid-until">Price guaranteed until</label>
            <input
              id="estimate-valid-until"
              className="input"
              type="date"
              min={shopDate(new Date(), timeZone)}
              value={validUntil}
              onChange={(e) => setValidUntil(e.target.value)}
            />
          </div>
          {error && (
            <p className="alert alert--danger" role="alert">
              {error}
            </p>
          )}
          <div className="dialog__actions">
            <button type="button" className="btn" onClick={() => setValidUntil(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn--primary"
              data-testid="estimate-save"
              disabled={busy || !validUntil}
              onClick={() => void run('estimate', validUntil)}
            >
              {busy ? 'Saving…' : 'Save estimate'}
            </button>
          </div>
        </Dialog>
      )}
      {orderDiscountFor && (
        <DiscountDialog
          title={`Discount — ${orderDiscountFor.description}`}
          base={money(orderDiscountFor.unitPrice)
            .times(keptOf(order, orderDiscountFor.pieces[0]!))
            .toFixed(2)}
          value={
            orderDiscountFor.lineId in order.discounts
              ? order.discounts[orderDiscountFor.lineId]!
              : orderDiscountFor.discount
          }
          onClose={() => setOrderDiscountFor(null)}
          onSave={(d) => {
            const lineId = orderDiscountFor.lineId;
            setOrder((o) => ({ ...o, discounts: { ...o.discounts, [lineId]: d } }));
            setOrderDiscountFor(null);
          }}
        />
      )}
      {reviewing && editOrder && orderBody && (
        <EditOrderReview
          invoiceId={editOrder}
          invoiceNumber={eo?.startedFrom.number ?? 0}
          customerName={eo?.customer.name ?? ''}
          body={orderBody}
          onClose={() => setReviewing(false)}
          onSaved={async (r) => {
            const back = eo?.startedFrom.id ?? editOrder;
            setReviewing(false);
            clear();
            await Promise.all(SALE_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey })));
            await qc.invalidateQueries({ queryKey: ['edit-order'] });
            // §25: the same invoice, revised; more to pay → Take payment on it.
            if (money(r.toPay).greaterThan(0)) void navigate(`/sales/invoices/${r.invoice.id}/pay`);
            else void navigate(`/sales/invoices/${r.invoice.id || back}`);
          }}
        />
      )}
      {askPin && p && (
        <ApprovalDialog
          priced={p}
          onClose={() => setAskPin(false)}
          onApproved={(a) => {
            setApproval(a);
            setAskPin(false);
          }}
        />
      )}
    </div>
  );
}

type SetTile = Extract<CatalogTile, { kind: 'SET' }>;

/** Units taken per piece of a set line in the cart (all of them unless lowered or removed). */
export function takenOf(line: CartLine): Taken {
  if (line.kind !== 'SET') return {};
  const taken: Taken = {};
  for (const id of line.removedSetItemIds) taken[id] = 0;
  for (const q of line.setItemQuantities) taken[q.setItemId] = q.quantity;
  return taken;
}

function CartRow({
  line,
  priced,
  setTile,
  selected,
  onSelect,
  piecesOpen,
  onTogglePieces,
  canChangePieces,
  onPieces,
  showProfit,
  approvedBy,
  onQty,
  onDiscount,
  onService,
  onNote,
  onRemove,
  isNew = false,
}: {
  /** Edit order (client 2026-12-30): a new line, tagged "New", with −qty+ in the Qty column. */
  isNew?: boolean;
  line: CartLine;
  priced: PricedLine | undefined;
  /** The set's tile (its pieces), for set lines. */
  setTile?: SetTile;
  /** The selected line shows − / +, Discount and Pieces under it. */
  selected: boolean;
  onSelect: () => void;
  piecesOpen: boolean;
  onTogglePieces: () => void;
  /** The set allows it and the person has SET_PIECE_REMOVE. */
  canChangePieces: boolean;
  onPieces: (taken: Taken) => void;
  showProfit: boolean;
  approvedBy: string | null;
  onQty: (q: number) => void;
  onDiscount: () => void;
  /** Change a service's price or note. */
  onService: () => void;
  /** Write the line's note (products and sets). */
  onNote: () => void;
  onRemove: () => void;
}) {
  const label = priced?.description ?? '…';
  const unit = priced ? formatMoney(priced.unitPrice) : '';
  const disc =
    priced && money(priced.discountAmount).greaterThan(0)
      ? `−${formatMoney(priced.discountAmount)}`
      : null;
  const note = priced ? lineCheckNote(priced.check, approvedBy) : null;
  // A one-line row shows a red "!" when the line needs attention (its text is on the selected line).
  const warning = [
    priced && !priced.enoughStock ? `Only ${priced.available} available.` : null,
    note && !note.approved ? note.text : null,
  ]
    .filter(Boolean)
    .join(' ');
  // Compact rows (client 2026-12-27, like OneClick): one line each, the whole text on hover; only
  // the selected line shows its details and buttons.
  const full = [
    label,
    priced?.detail,
    line.kind !== 'SERVICE' && line.note ? `Note: ${line.note}` : null,
  ]
    .filter(Boolean)
    .join(' — ');
  return (
    <div
      role="group"
      className={`cart-row${selected ? ' cart-row--selected' : ''}`}
      aria-label={`Line ${label}`}
    >
      <div className="sale-cart__grid cart-row__main">
        <div className="cart-row__item">
          <button
            type="button"
            className="cart-row__name"
            aria-pressed={selected}
            title={full}
            onClick={onSelect}
          >
            {warning && !selected && (
              <span className="cart-row__flag" title={warning} aria-label={warning}>
                !
              </span>
            )}
            {label}
            {isNew && (
              <span className="pill pill--ok eo-new" data-testid="eo-new">
                New
              </span>
            )}
            {!selected && disc && <span className="cart-row__inline"> · disc {disc}</span>}
          </button>
          {/* Client 2026-12-28: always visible, so a kept set discount is never missed. */}
          {priced?.setDiscountKept && (
            <span className="cart-row__sub cart-row__kept" data-testid="set-discount-kept">
              Set discount kept −{formatMoney(priced.setDiscountKept)}
            </span>
          )}
          {selected && (
            <>
              {priced?.detail && <span className="cart-row__sub">{priced.detail}</span>}
              {line.kind !== 'SERVICE' && disc && priced && (
                <span className="cart-row__sub" data-testid="line-discount">
                  {lineDiscountText(line.discountEach, priced.discountAmount)}
                </span>
              )}
              {line.kind !== 'SERVICE' && line.note && (
                <span className="cart-row__sub cart-row__note" data-testid="line-note">
                  Note: {line.note}
                </span>
              )}
              {priced && money(priced.billShare).greaterThan(0) && (
                <span className="cart-row__sub">
                  Bill discount share: +{formatMoney(priced.billShare)}
                </span>
              )}
              {priced?.priceNote && (
                <span className="cart-row__sub" data-testid="price-note">
                  {priced.priceNote}
                </span>
              )}
              {priced && !priced.enoughStock && (
                <span className="cart-row__warn">Only {priced.available} available.</span>
              )}
              {showProfit && priced?.owner && (
                <span className="cart-row__sub cart-row__owner">
                  Cost {formatMoney(priced.owner.cost)} · Profit {formatMoney(priced.owner.profit)}
                  {priced.owner.marginPct ? ` (${priced.owner.marginPct}%)` : ''}
                  {line.kind === 'SERVICE'
                    ? ''
                    : ` · Lowest ${formatMoney(priced.owner.lowestAllowedPrice)}`}
                </span>
              )}
              {note && (
                <span
                  className={note.approved ? 'cart-row__sub' : 'cart-row__warn'}
                  data-testid="line-check"
                >
                  {note.text}
                </span>
              )}
            </>
          )}
        </div>
        {isNew ? (
          <MiniStepper
            label={label}
            value={line.quantity}
            min={0}
            max={999}
            onChange={(q) => onQty(q)}
          />
        ) : (
          <span className="cart-row__qty" aria-label={`Quantity ${label}`}>
            {line.quantity}
          </span>
        )}
        <span className="sale-cart__r cart-row__price">{unit}</span>
        <span className="sale-cart__r cart-row__amount">
          {priced ? formatMoney(priced.lineTotal) : ''}
        </span>
        <button
          type="button"
          className="cart-row__remove"
          aria-label={`Remove line ${label}`}
          onClick={onRemove}
        >
          ✕
        </button>
      </div>
      {selected && (
        <div className="cart-row__actions">
          {/* Edit order: −qty+ is already in the Qty column. */}
          {!isNew && (
            <>
              <button
                type="button"
                className="cart-row__step"
                aria-label={`One less ${label}`}
                onClick={() => onQty(line.quantity - 1)}
              >
                −
              </button>
              <button
                type="button"
                className="cart-row__step"
                aria-label={`One more ${label}`}
                onClick={() => onQty(line.quantity + 1)}
              >
                +
              </button>
            </>
          )}
          {line.kind === 'SERVICE' ? (
            <button type="button" className="cart-row__action" onClick={onService}>
              Edit price or note
            </button>
          ) : (
            <>
              <button type="button" className="cart-row__action" onClick={onDiscount}>
                Discount
              </button>
              <button type="button" className="cart-row__action" onClick={onNote}>
                Note
              </button>
            </>
          )}
          {setTile && canChangePieces && (
            <button
              type="button"
              className="cart-row__action"
              aria-expanded={piecesOpen}
              onClick={onTogglePieces}
            >
              Pieces
            </button>
          )}
        </div>
      )}
      {piecesOpen && setTile && (
        <div className="cart-row__panel">
          <SetPieces
            tile={setTile}
            taken={takenOf(line)}
            canChange={canChangePieces}
            onChange={onPieces}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The pieces of a set line in the cart (client request 3): take fewer of a piece (3 of 4 chairs)
 * or remove it, right here. The server prices the line again by calculations.md §5.
 */
function SetPieces({
  tile,
  taken,
  canChange,
  onChange,
}: {
  tile: SetTile;
  taken: Taken;
  canChange: boolean;
  onChange: (taken: Taken) => void;
}) {
  const units = (id: string, quantity: number) => taken[id] ?? quantity;
  const left = tile.pieces.filter((x) => units(x.setItemId, x.quantity) > 0).length;
  const set = (id: string, n: number) => onChange({ ...taken, [id]: n });
  return (
    <ul className="cart-pieces" aria-label={`Pieces of ${tile.name}`}>
      {tile.pieces.map((x) => {
        const n = units(x.setItemId, x.quantity);
        const last = n > 0 && left === 1;
        return (
          <li key={x.setItemId} data-removed={n === 0 || undefined}>
            <span className="cart-pieces__name">
              {x.quantity > 1 ? `${n} of ${x.quantity} × ` : ''}
              {x.name}
            </span>
            {canChange && (
              <span className="cart-pieces__actions">
                {x.quantity > 1 && n > 0 && (
                  <span className="qty qty--small">
                    <button
                      type="button"
                      aria-label={`One less ${x.name}`}
                      disabled={n <= 1}
                      onClick={() => set(x.setItemId, n - 1)}
                    >
                      −
                    </button>
                    <button
                      type="button"
                      aria-label={`One more ${x.name}`}
                      disabled={n >= x.quantity}
                      onClick={() => set(x.setItemId, n + 1)}
                    >
                      +
                    </button>
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={last}
                  title={last ? 'A set line keeps at least one piece' : undefined}
                  aria-label={`${n > 0 ? 'Remove' : 'Put back'} ${x.name}`}
                  onClick={() => set(x.setItemId, n > 0 ? 0 : x.quantity)}
                >
                  {n > 0 ? 'Remove' : 'Put back'}
                </button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Totals({
  p,
  units,
  hasDelivery,
  showProfit,
}: {
  p: PricedCart;
  units: number;
  hasDelivery: boolean;
  showProfit: boolean;
}) {
  const t = p.totals;
  return (
    <div aria-label="Totals" className="sale-cart__totals">
      {/* Items before discount only when there is a discount (client 2026-12-27: room for lines). */}
      {money(t.discountTotal).greaterThan(0) && (
        <>
          <div className="sum-row sum-row--items">
            <span>Items ({units})</span>
            <span>{formatMoney(t.itemsTotal)}</span>
          </div>
          <div className="sum-row">
            <span>Discount</span>
            <span>−{formatMoney(t.discountTotal)}</span>
          </div>
        </>
      )}
      {hasDelivery && (
        <div className="sum-row">
          <span>Delivery</span>
          <span data-testid="sale-delivery">{formatMoney(t.deliveryCharge)}</span>
        </div>
      )}
      <div className="sum-row">
        <span>Subtotal</span>
        <span data-testid="sale-subtotal">{formatMoney(t.subtotal)}</span>
      </div>
      <div className="sum-row">
        <span>
          GST {money(t.taxRatePct).toString()}%{' '}
          {money(t.taxableBase).equals(t.subtotal) ? '' : `(on ${formatMoney(t.taxableBase)})`}
        </span>
        <span data-testid="sale-gst">{formatMoney(t.taxTotal)}</span>
      </div>
      <div className="sum-row sale-cart__total">
        <span>Total</span>
        <span data-testid="sale-total">{formatMoney(t.total)}</span>
      </div>
      {/* One short line; not shown at all while "Hide profit" is on (owner 2026-12-23). */}
      {p.owner && showProfit && (
        <div
          className="owner-box sale-cart__profit"
          data-testid="sale-profit"
          title="Delivery charge and GST are not counted as profit."
        >
          Profit on this sale <strong>{formatMoney(p.owner.profit)}</strong>
          {p.owner.marginPct ? ` · ${p.owner.marginPct}%` : ''} · min {p.owner.minProfitPct}%
        </div>
      )}
    </div>
  );
}

/** "Payment due" in a pop-up: On receipt / 15 / 30 days / a date; saved with "Save". */
function PaymentDueDialog({
  today,
  defaultDays,
  value,
  onClose,
  onSave,
}: {
  today: string;
  defaultDays: number;
  value: string;
  onClose: () => void;
  onSave: (date: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <Dialog title="Payment due" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft);
        }}
      >
        <PaymentDueField
          id="payment-due"
          testId="pos-payment-due"
          label="Payment due (printed on the invoice)"
          today={today}
          defaultDays={defaultDays}
          value={draft}
          onChange={setDraft}
          autoFocus
        />
        <div className="dialog__actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary">
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** "Note on invoice" in a pop-up: one line, a character counter; Enter or "Save note" saves. */
function InvoiceNoteDialog({
  value,
  onClose,
  onSave,
}: {
  value: string;
  onClose: () => void;
  onSave: (note: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <Dialog title="Note on invoice" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft.trim());
        }}
      >
        <InvoiceNoteField
          id="invoice-note"
          testId="pos-invoice-note"
          value={draft}
          onChange={setDraft}
          autoFocus
          counter
        />
        <div className="dialog__actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary">
            Save note
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** The line's note: printed under it on the invoice and the estimate (owner 2026-12-23). */
function LineNoteDialog({
  name,
  value,
  onClose,
  onSave,
}: {
  name: string;
  value: string;
  onClose: () => void;
  onSave: (note: string | null) => void;
}) {
  const [text, setText] = useState(value);
  return (
    <Dialog title={`Note — ${name}`} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(text.trim() || null);
        }}
      >
        <div className="field">
          <label htmlFor="line-note">Note for this line (printed on the invoice)</label>
          <input
            id="line-note"
            className="input"
            maxLength={200}
            autoFocus
            placeholder="e.g. Legs in black"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div className="dialog__actions">
          {value && (
            <button type="button" className="btn" onClick={() => onSave(null)}>
              Remove note
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary">
            Save note
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function DiscountDialog({
  title,
  base,
  value,
  quantity = 1,
  each = null,
  onClose,
  onSave,
}: {
  title: string;
  base: string;
  value: Discount;
  /** The line's quantity: above 1, an Amount can be "$ off each" (client 2026-12-28). */
  quantity?: number;
  /** The amount off one unit, when the line has "$ off each". */
  each?: string | null;
  onClose: () => void;
  /** `each`: the amount off one unit ("$ off each"), or null. */
  onSave: (d: Discount, each: string | null) => void;
}) {
  const [type, setType] = useState<'PERCENT' | 'AMOUNT'>(value?.type ?? 'AMOUNT');
  const [amount, setAmount] = useState(each ?? value?.value ?? '');
  // "$ off each" is the default for a new Amount discount; a line already "$ off this line" keeps it.
  const [perUnit, setPerUnit] = useState(each !== null || value?.type !== 'AMOUNT');
  const eachMode = type === 'AMOUNT' && quantity > 1 && perUnit;
  const ok = amount.trim() === '' || /^\d{1,8}(\.\d{1,2})?$/.test(amount.trim());
  const off =
    ok && amount.trim()
      ? type === 'PERCENT'
        ? percentOf(base, amount.trim())
        : eachMode
          ? money(amount.trim()).times(quantity)
          : money(amount.trim())
      : money('0');
  const tooMuch = off.greaterThan(base);
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="choice-group" role="group" aria-label="Discount type">
        <button
          type="button"
          className="choice"
          aria-pressed={type === 'AMOUNT'}
          onClick={() => setType('AMOUNT')}
        >
          Amount ($)
        </button>
        <button
          type="button"
          className="choice"
          aria-pressed={type === 'PERCENT'}
          onClick={() => setType('PERCENT')}
        >
          Percent (%)
        </button>
      </div>
      <div className="field">
        <label htmlFor="discount-value">Discount</label>
        <input
          id="discount-value"
          className="input"
          inputMode="decimal"
          aria-invalid={!!moneyProblem(amount)}
          value={amount}
          onChange={(e) => setAmount(amountText(e.target.value))}
        />
        {moneyProblem(amount) && <span className="field__error">{moneyProblem(amount)}</span>}
        {ok && tooMuch && (
          <span className="field__error">The discount is more than the price.</span>
        )}
      </div>
      {type === 'AMOUNT' && quantity > 1 && (
        <div className="choice-group" role="group" aria-label="Amount off">
          <button
            type="button"
            className="choice"
            aria-pressed={perUnit}
            onClick={() => setPerUnit(true)}
          >
            $ off each
          </button>
          <button
            type="button"
            className="choice"
            aria-pressed={!perUnit}
            onClick={() => setPerUnit(false)}
          >
            $ off this line
          </button>
        </div>
      )}
      {eachMode && ok && amount.trim() && (
        <p className="strong" style={{ margin: 0 }} data-testid="discount-each">
          {quantity} × {formatMoney(money(amount.trim()).toFixed(2))} ={' '}
          {formatMoney(off.toFixed(2))} off
        </p>
      )}
      <div className="sum-row">
        <span>Price</span>
        <span>{formatMoney(base)}</span>
      </div>
      <div className="sum-row">
        <span>After discount</span>
        <span>{ok ? formatMoney(money(base).minus(off).toFixed(2)) : '—'}</span>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Above your own limit or below the minimum profit, a Manager or the Owner enters their PIN.
      </p>
      {/* Client 2026-12-31: no "No discount" button; only a set discount can be removed. */}
      {value && (
        <button
          type="button"
          className="discount-remove"
          data-testid="discount-remove"
          onClick={() => onSave(null, null)}
        >
          Remove discount
        </button>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!ok || tooMuch}
          onClick={() => {
            if (!amount.trim() || !money(amount.trim()).greaterThan(0)) return onSave(null, null);
            const value = money(amount.trim()).toFixed(2);
            if (eachMode) onSave({ type: 'AMOUNT', value: off.toFixed(2) }, value);
            else onSave({ type, value: amount.trim() }, null);
          }}
        >
          Apply discount
        </button>
      </div>
    </Dialog>
  );
}

/** Discount approval (docs/screens/DiscountApproval.dc.html): a Manager or the Owner enters a PIN. */
function ApprovalDialog({
  priced,
  onClose,
  onApproved,
}: {
  priced: PricedCart;
  onClose: () => void;
  onApproved: (a: { priceKey: string; token: string; by: string }) => void;
}) {
  // Below the minimum profit with "Owner only" in Settings: only the Owner is offered.
  const approvers = useApprovers(priced.ownerApprovalOnly);
  const [approverId, setApproverId] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const lines = priced.lines.filter((l) => l.check.result === 'needsPin');
  const submit = async () => {
    setError(null);
    try {
      const r = await api<{ token: string }>('/approvals', {
        method: 'POST',
        body: { approverId, pin, action: 'SALE_PRICE', details: { cart: priced.priceKey } },
      });
      onApproved({
        priceKey: priced.priceKey,
        token: r.token,
        by: approvers.data?.find((a) => a.id === approverId)?.fullName ?? '',
      });
    } catch (e) {
      setError(errorMessage(e));
      setPin('');
    }
  };
  return (
    <Dialog title="Discount needs approval" onClose={onClose}>
      {lines.map((l) => (
        <p key={l.index} style={{ margin: 0 }}>
          <strong>{l.description}</strong>
          {l.detail ? ` · ${l.detail}` : ''}:{' '}
          {l.kind === 'SERVICE' ? '' : `${formatMoney(l.lineGross)} → `}
          {formatMoney(l.lineTotal)} ({l.check.reasons.map((r) => REASON[r]).join(', ')})
        </p>
      ))}
      <p className="muted small" style={{ margin: 0 }} data-testid="approval-who">
        {priced.ownerApprovalOnly
          ? 'Below the minimum profit: only the Owner can approve this (Settings → Discounts & profit).'
          : 'A Manager or the Owner must enter their PIN on this computer.'}
      </p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="approval-approver">Approved by</label>
          <select
            id="approval-approver"
            className="input"
            value={approverId}
            onChange={(e) => setApproverId(e.target.value)}
          >
            <option value="">Choose…</option>
            {approvers.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.fullName} ({a.role})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="approval-pin">PIN</label>
          <input
            id="approval-pin"
            className="input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
          />
        </div>
      </div>
      {error && (
        <p className="alert alert--danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!approverId || !pin}
          onClick={() => void submit()}
        >
          Approve discount
        </button>
      </div>
    </Dialog>
  );
}
