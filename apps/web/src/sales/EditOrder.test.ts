import { describe, expect, it } from 'vitest';
import { creditReason } from './CancelPiecesDialog';
import {
  NO_CHANGES,
  discountLabel,
  editOrderBody,
  editOrderHeadline,
  editOrderMoneyLines,
  hasChanges,
  keptOf,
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
  creditNotes: [],
  newInvoice: null,
  changes: [],
  creditTotal: '0.00',
  creditUsed: '0.00',
  toPay: '0.00',
  back: '0.00',
  financeSale: false,
  ownerChoiceMatters: false,
  ...over,
});

describe('Edit order: what the screen sends and shows (client 2026-12-29, calculations §23)', () => {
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
  it('23.1 the customer pays the difference', () => {
    const p = preview({
      toPay: '68.14',
      creditNotes: [
        {
          invoiceId: 'i1',
          invoiceNumber: 184,
          lines: [],
          subtotal: '314.10',
          taxTotal: '15.71',
          total: '329.81',
          toBalance: '0.00',
          used: '329.81',
          refunds: [],
          storeCredit: '0.00',
        },
      ],
      newInvoice: {
        lines: [],
        totals: { subtotal: '379.00', taxTotal: '18.95', total: '397.95', deliveryCharge: '0.00' },
        needsApproval: false,
        ownerApprovalOnly: false,
        problems: [],
      },
    });
    expect(editOrderHeadline(p)).toBe('Customer pays $68.14');
    expect(editOrderMoneyLines(p)).toEqual([
      'Credit note for invoice #184: $314.10 + GST $15.71 = $329.81',
      '  $329.81 pays the new invoice',
      'New invoice: $379.00 + GST $18.95 = $397.95',
    ]);
  });
  it('23.4 money back by cash, rounded', () => {
    const p = preview({
      back: '119.80',
      creditNotes: [
        {
          invoiceId: 'i1',
          invoiceNumber: 184,
          lines: [],
          subtotal: '314.10',
          taxTotal: '15.71',
          total: '329.81',
          toBalance: '0.00',
          used: '210.00',
          refunds: [
            {
              method: 'CASH',
              label: 'Cash',
              amount: '119.81',
              cashRounding: '-0.01',
              refund: '119.80',
            },
          ],
          storeCredit: '0.00',
        },
      ],
    });
    expect(editOrderHeadline(p)).toBe('Back to the customer $119.80');
    expect(editOrderMoneyLines(p)).toContain('  $119.80 back by Cash (cash rounding -$0.01)');
  });
  it('nothing to pay, nothing back; labels', () => {
    expect(editOrderHeadline(preview({}))).toBe('Nothing to pay, nothing back');
    expect(discountLabel(null)).toBe('No discount');
    expect(discountLabel({ type: 'PERCENT', value: '10.00' })).toBe('10% off');
    expect(discountLabel({ type: 'AMOUNT', value: '50' })).toBe('$50.00 off');
    expect(creditReason('ORDER_EDITED')).toBe('order changed');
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
});
