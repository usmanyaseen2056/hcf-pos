import { describe, expect, it } from 'vitest';
import { creditReason } from './CancelPiecesDialog';
import {
  NO_CHANGES,
  discountLabel,
  editOrderBody,
  editOrderHeadline,
  editOrderMoneyLines,
  editOrderSummary,
  hasChanges,
  keptOf,
  lineUnits,
  orderItemCount,
  refundCheck,
  suggestedRefundRows,
} from './EditOrder';
import type { EditOrderOptions, EditOrderPreview } from './api';

const piece = (componentId: string, open: number) => ({
  componentId,
  pieceName: 'Piece',
  code: 'X',
  colour: 'Black',
  quantity: open,
  deliveredQty: 0,
  cancelledQty: 0,
  returnedQty: 0,
  open,
  outForDelivery: 0,
  onDelivery: [],
});

const options: EditOrderOptions = {
  startedFrom: { id: 'i1', number: 184 },
  orderInvoiceId: 'i1',
  customer: { id: 'c1', name: 'Sarah Thompson' },
  invoices: [{ id: 'i1', number: 184 }],
  revisionNo: 0,
  subtotal: '1692.10',
  taxTotal: '84.61',
  taxRatePct: '5',
  total: '1776.71',
  paid: '1776.71',
  lines: [
    {
      invoiceId: 'i1',
      invoiceNumber: 184,
      lineId: 'l1',
      kind: 'ITEM',
      description: 'Oslo Coffee Table',
      colour: 'Walnut',
      code: 'OSL',
      quantity: 1,
      unitPrice: '299.00',
      discount: null,
      lineTotal: '299.00',
      fulfilment: 'DELIVERY',
      note: null,
      pieces: [piece('p1', 1)],
      editable: true,
      locked: null,
    },
  ],
  fulfilment: 'DELIVERY',
  newItemsDelivery: null,
  financeSale: false,
  canEdit: true,
  history: null,
};

const preview = (over: Partial<EditOrderPreview>): EditOrderPreview => ({
  revisionNo: 1,
  changes: [],
  before: { subtotal: '1692.10', taxTotal: '84.61', total: '1776.71' },
  after: {
    itemsTotal: '1757.00',
    discountTotal: '0.00',
    deliveryCharge: '79.00',
    subtotal: '1757.00',
    taxTotal: '87.85',
    total: '1844.85',
  },
  difference: '68.14',
  lines: [],
  removed: [],
  problems: [],
  needsApproval: false,
  ownerApprovalOnly: false,
  paid: '1776.71',
  toPay: '0.00',
  back: '0.00',
  refunds: [],
  storeCredit: '0.00',
  financeSale: false,
  ownerChoiceMatters: false,
  ...over,
});

describe('Edit order: what the screen sends and shows (client 2026-12-30, calculations §25)', () => {
  it('sends only what changed', () => {
    const none = editOrderBody(options, NO_CHANGES, []);
    expect(none.pieces).toEqual([]);
    expect(hasChanges(none)).toBe(false);
    // Same number as before, and the same discount: nothing changed.
    expect(
      hasChanges(editOrderBody(options, { keeps: { p1: 1 }, discounts: { l1: null } }, [])),
    ).toBe(false);
    const removed = editOrderBody(options, { keeps: { p1: 0 }, discounts: {} }, []);
    expect(removed.pieces).toEqual([{ componentId: 'p1', keep: 0 }]);
    expect(hasChanges(removed)).toBe(true);
    const d = { type: 'PERCENT' as const, value: '10' };
    expect(editOrderBody(options, { keeps: {}, discounts: { l1: d } }, []).discounts).toEqual([
      { lineId: 'l1', discount: d },
    ]);
  });
  it('keeps every unit still to come unless changed', () => {
    expect(keptOf(NO_CHANGES, options.lines[0]!.pieces[0]!)).toBe(1);
    expect(keptOf({ keeps: { p1: 3 }, discounts: {} }, options.lines[0]!.pieces[0]!)).toBe(3);
  });
  it('25.1 same invoice, new total: the customer pays the difference', () => {
    const p = preview({ toPay: '68.14' });
    expect(editOrderHeadline(p)).toBe('Customer pays $68.14');
    expect(editOrderMoneyLines(p)).toEqual([
      'Invoice total: $1,776.71 → $1,844.85 (+$68.14)',
      'New total: $1,757.00 + GST $87.85 = $1,844.85',
      'Already paid: $1,776.71',
      '  $68.14 still to pay on this invoice',
    ]);
  });
  it('25.4 money back by cash, rounded', () => {
    const p = preview({
      after: { ...preview({}).after, total: '1656.90' },
      difference: '-119.81',
      back: '119.80',
      refunds: [
        {
          method: 'CASH',
          label: 'Cash',
          amount: '119.81',
          cashRounding: '-0.01',
          refund: '119.80',
        },
      ],
    });
    expect(editOrderHeadline(p)).toBe('Back to customer $119.80');
    expect(editOrderMoneyLines(p)[0]).toBe('Invoice total: $1,776.71 → $1,656.90 (−$119.81)');
    expect(editOrderMoneyLines(p)).toContain('  $119.80 back by Cash (cash rounding -$0.01)');
  });
  it('25.6 Finance: store credit', () => {
    const p = preview({ back: '119.81', storeCredit: '119.81', financeSale: true });
    expect(editOrderMoneyLines(p)).toContain("  $119.81 to the customer's store credit");
  });
  it('nothing to pay, nothing back; labels', () => {
    expect(editOrderHeadline(preview({}))).toBe('No change');
    expect(discountLabel(null)).toBe('No discount');
    expect(discountLabel({ type: 'PERCENT', value: '10.00' })).toBe('10% off');
    expect(discountLabel({ type: 'AMOUNT', value: '50' })).toBe('$50.00 off');
    expect(creditReason('ORDER_EDITED')).toBe('order changed');
  });
});

describe('Edit order screen like the POS cart (client 2026-12-30)', () => {
  it('item count = every item on the order after the edit, plus new items', () => {
    expect(orderItemCount(options, NO_CHANGES, 0)).toBe(1);
    expect(orderItemCount(options, { keeps: { p1: 0 }, discounts: {} }, 1)).toBe(1);
    expect(orderItemCount(options, { keeps: { p1: 3 }, discounts: {} }, 2)).toBe(5);
    expect(lineUnits({ keeps: { p1: 0 }, discounts: {} }, options.lines[0]!)).toEqual({
      before: 1,
      now: 0,
    });
  });
  it('live summary: before any change the invoice as it is; then the new total and who pays', () => {
    expect(editOrderSummary(options, null)).toEqual({
      subtotal: '1692.10',
      taxTotal: '84.61',
      taxRatePct: '5',
      total: '1776.71',
      paid: '1776.71',
      headline: 'No change',
    });
    expect(editOrderSummary(options, preview({ toPay: '68.14' }))).toMatchObject({
      subtotal: '1757.00',
      taxTotal: '87.85',
      total: '1844.85',
      headline: 'Customer pays $68.14',
    });
    expect(editOrderSummary(options, preview({ back: '119.81' })).headline).toBe(
      'Back to customer $119.81',
    );
  });
});

describe('Give refund (client 2026-12-30)', () => {
  const back = preview({
    back: '119.81',
    refunds: [
      { method: 'CARD', label: 'Card', amount: '119.81', cashRounding: '0.00', refund: '119.81' },
    ],
  });
  const row = (method: 'CARD' | 'ETRANSFER' | 'CASH' | 'STORE_CREDIT', amount: string) => ({
    method,
    amount,
    reference: '',
  });
  it('starts with the way the customer paid', () => {
    expect(suggestedRefundRows(back)).toEqual([row('CARD', '119.81')]);
    expect(
      suggestedRefundRows(preview({ back: '119.81', storeCredit: '119.81', financeSale: true })),
    ).toEqual([row('STORE_CREDIT', '119.81')]);
  });
  it('as paid: no Owner; another method or store credit: Owner PIN; cash rounded', () => {
    expect(refundCheck(back, [row('CARD', '119.81')])).toMatchObject({
      ok: true,
      ownerNeeded: false,
      remaining: '0.00',
    });
    expect(refundCheck(back, [row('CASH', '119.81')])).toMatchObject({
      ok: true,
      ownerNeeded: true,
      cash: { handed: '119.80', rounding: '-0.01' },
    });
    expect(refundCheck(back, [row('STORE_CREDIT', '119.81')]).ownerNeeded).toBe(true);
  });
  it('split: remaining to refund, and why it cannot be saved yet', () => {
    const r = refundCheck(back, [row('CARD', '100.00'), row('CASH', '')]);
    expect(r).toMatchObject({ ok: false, remaining: '19.81' });
    expect(r.problem).toContain('add up to 119.81');
    expect(refundCheck(back, [row('CARD', '100.00'), row('CASH', '19.81')])).toMatchObject({
      ok: true,
      ownerNeeded: true,
      remaining: '0.00',
      cash: { handed: '19.80', rounding: '-0.01' },
    });
  });
  it('Finance sale: store credit only', () => {
    const f = preview({ back: '119.81', storeCredit: '119.81', financeSale: true });
    expect(refundCheck(f, [row('CARD', '119.81')]).problem).toContain('store credit only');
    expect(refundCheck(f, [row('STORE_CREDIT', '119.81')])).toMatchObject({
      ok: true,
      ownerNeeded: false,
    });
  });
});

describe('Edit order on the invoice history (owner 2026-12-29: plain lines)', () => {
  it('shows the changes as lines, not "0: — → …"', async () => {
    const { orderEditedLines } = await import('./InvoicePage');
    const { describeDetails } = await import('../settings/ActivityTab');
    const details = {
      changes: [
        'Removed 1 × Oslo Coffee Table — Oak (invoice #196)',
        'Added 1 × Accent Cushion Set',
      ],
      creditNotes: ['CN-15 (invoice #196)'],
      newInvoice: '#205',
      reason: 'Customer changed the order',
    };
    expect(orderEditedLines(details)).toEqual([
      'Removed 1 × Oslo Coffee Table — Oak (invoice #196)',
      'Added 1 × Accent Cushion Set',
      'Credit note CN-15 (invoice #196)',
      'New invoice #205',
      'Customer changed the order',
    ]);
    const text = describeDetails(details);
    expect(text).toContain(
      'Removed 1 × Oslo Coffee Table — Oak (invoice #196) · Added 1 × Accent Cushion Set',
    );
    expect(text).not.toContain('0:');
  });
  it('§25: a revision shows its totals', async () => {
    const { orderEditedLines } = await import('./InvoicePage');
    expect(
      orderEditedLines({
        changes: ['Removed 1 × Oslo Coffee Table — Walnut', 'Added 1 × Oslo Coffee Table — Oak'],
        revision: 1,
        totalBefore: '1776.71',
        totalAfter: '1844.85',
        reason: 'Customer changed the order',
      }),
    ).toEqual([
      'Removed 1 × Oslo Coffee Table — Walnut',
      'Added 1 × Oslo Coffee Table — Oak',
      'Revision 1: total $1,776.71 → $1,844.85',
      'Customer changed the order',
    ]);
  });
});
