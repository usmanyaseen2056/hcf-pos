/** Owner testing of real-shop scenarios A1–B6 (2026-12-05): the screen rules, without a browser. */
import { describe, expect, it } from 'vitest';
import type { EstimateDetail, InvoiceDetail, PricedLine } from './api';
import { cartFromEstimate } from './api';
import { pendingByDefault } from './DeliveriesPages';
import { cancelSplitLines, historyDetails, historyTitle, historyWho } from './InvoicePage';
import { hasPickupToHandOver, methodHelp, overpaymentNote } from './PaymentPage';
import { lineCheckNote } from './PosPage';

describe('4. overpayment goes to store credit — said before confirming', () => {
  const base = { balance: '397.95', customerName: 'Sarah Thompson' };
  it('names the customer and formats the money', () => {
    expect(overpaymentNote({ ...base, method: 'CARD', paying: '500.00' })).toBe(
      "Extra $102.05 goes to Sarah Thompson's store credit.",
    );
    expect(overpaymentNote({ ...base, method: 'ETRANSFER', paying: '1500' })).toBe(
      "Extra $1,102.05 goes to Sarah Thompson's store credit.",
    );
  });
  it('says nothing when nothing is extra, or for cash (change) and store credit', () => {
    expect(overpaymentNote({ ...base, method: 'CARD', paying: '397.95' })).toBeNull();
    expect(overpaymentNote({ ...base, method: 'CASH', paying: '500' })).toBeNull();
    expect(overpaymentNote({ ...base, method: 'CARD', paying: null })).toBeNull();
  });
  it('Finance can pay at most the balance (client 2026-12-11)', () => {
    expect(overpaymentNote({ ...base, method: 'FINANCE', paying: '400.00' })).toBe(
      'Finance can pay at most the balance: $397.95.',
    );
  });
});

describe('11. only the help line of the chosen method', () => {
  it('cash says nothing about cards or e-Transfers', () => {
    const cash = methodHelp('CASH', '0');
    expect(cash).toMatch(/rounded to 5¢/);
    expect(cash).not.toMatch(/card|e-Transfer/i);
    expect(methodHelp('CARD', '0')).toMatch(/card machine/);
    expect(methodHelp('ETRANSFER', '0')).toMatch(/arrived in the bank/);
    expect(methodHelp('STORE_CREDIT', '1446.9')).toMatch(/\$1,446\.90/);
    // Client 2026-12-12: one short line for Finance.
    expect(methodHelp('FINANCE', '0')).toBe(
      'Finance pays the shop later — see Finance to collect.',
    );
  });
});

describe('1. "Customer takes it now" is offered only for pickup pieces not planned yet', () => {
  const invoice = (
    fulfilment: 'PICKUP' | 'DELIVERY',
    delivered: number,
    deliveries: InvoiceDetail['deliveries'] = [],
  ) =>
    ({
      lines: [
        {
          fulfilment,
          components: [{ quantity: 1, deliveredQty: delivered, returnedQty: 0, cancelledQty: 0 }],
        },
      ],
      deliveries,
    }) as unknown as Pick<InvoiceDetail, 'lines' | 'deliveries'>;
  it('pickup not handed over, nothing scheduled → offered', () => {
    expect(hasPickupToHandOver(invoice('PICKUP', 0))).toBe(true);
  });
  it('delivery lines, already picked up, or a pickup already scheduled → not offered', () => {
    expect(hasPickupToHandOver(invoice('DELIVERY', 0))).toBe(false);
    expect(hasPickupToHandOver(invoice('PICKUP', 1))).toBe(false);
    expect(
      hasPickupToHandOver(
        invoice('PICKUP', 0, [
          { type: 'PICKUP', status: 'SCHEDULED' } as InvoiceDetail['deliveries'][number],
        ]),
      ),
    ).toBe(false);
  });
});

describe('3. Mark delivered: e-Transfer pending by default for Cashiers', () => {
  it('ticked for people who cannot confirm e-Transfers, not for Owner/Manager', () => {
    expect(pendingByDefault(false)).toBe(true);
    expect(pendingByDefault(true)).toBe(false);
  });
});

describe('6. after a PIN approval the red "PIN needed" note goes', () => {
  const needsPin: PricedLine['check'] = { result: 'needsPin', reasons: ['OVER_DISCOUNT_LIMIT'] };
  it('red before, a quiet "Approved by" after', () => {
    expect(lineCheckNote(needsPin, null)).toEqual({
      text: 'PIN needed: more discount than your limit',
      approved: false,
    });
    expect(lineCheckNote(needsPin, 'Maria S.')).toEqual({
      text: 'Approved by Maria S.',
      approved: true,
    });
  });
  it('a blocked price stays refused; a fine price shows nothing', () => {
    expect(
      lineCheckNote({ result: 'blocked', reasons: ['BELOW_PROFIT_FLOOR'] }, 'Owner')?.approved,
    ).toBe(false);
    expect(lineCheckNote({ result: 'ok', reasons: [] }, null)).toBeNull();
  });
});

describe('8. estimate → sale: the cart opens with the estimate’s lines', () => {
  const estimate = (cart: EstimateDetail['cart']): EstimateDetail => ({
    id: 'e1',
    label: 'E-17',
    issuedAt: '2026-12-01T18:00:00Z',
    status: 'SENT',
    preparedBy: 'Ayesha K.',
    notes: null,
    customer: { id: 'c-sarah', name: 'Sarah Thompson', phone: null, email: null },
    lines: [
      {
        description: 'Milano Sofa 3-Seater',
        quantity: 1,
        estUnitPrice: '1299.00',
        estAmount: '1299.00',
      },
      { description: 'Delivery', quantity: 1, estUnitPrice: '79.00', estAmount: '79.00' },
    ],
    totals: { subtotal: '1378.00', taxTotal: '68.90', total: '1446.90' },
    quotation: null,
    invoice: null,
    cart,
  });
  it('made on the sale screen: the same items, discounts and delivery, for the same customer', () => {
    const cart = {
      lines: [
        {
          kind: 'ITEM' as const,
          skuId: 'sku-milano',
          quantity: 1,
          discount: { type: 'PERCENT' as const, value: '10' },
          fulfilment: 'DELIVERY' as const,
        },
      ],
      billDiscount: null,
      deliveryCharge: '79',
    };
    expect(cartFromEstimate(estimate(cart))).toEqual({
      cart: { ...cart, customerId: 'c-sarah' },
      addYourself: [],
    });
  });
  it('written by hand: the lines are listed to add (not the delivery line)', () => {
    expect(cartFromEstimate(estimate(null))).toEqual({
      cart: null,
      addYourself: ['1 × Milano Sofa 3-Seater'],
    });
  });
});

describe('9. history names the approver and shows the refund on its own line', () => {
  const line = (h: Partial<InvoiceDetail['history'][number]>) => ({
    at: '2026-12-05T18:00:00Z',
    action: 'ORDER_CANCELLED',
    by: 'Owner',
    workstation: 'PC-1',
    approvedBy: 'Maria S.',
    details: {
      reason: 'Customer changed mind',
      advance: '500.00 refunded (Card)',
      approvedBy: 'x',
    },
    ...h,
  });
  it('Order cancelled · approved by Maria S. (by Owner on PC-1)', () => {
    const h = line({});
    expect(`${historyTitle(h)}${historyWho(h)}`).toBe(
      'Order cancelled · approved by Maria S. (by Owner on PC-1)',
    );
    expect(historyDetails(h)).toBe('Customer changed mind');
  });
  it('the store credit part of a cancelled order is shown', () => {
    const details = { reason: 'Other', advance: 'Card 10.00 · Store credit 200.00' };
    expect(historyDetails(line({ details: { ...details, storeCredit: '200.00' } }))).toBe(
      'Other · $200.00 to store credit',
    );
  });
  it('the cancel screen lists the split before confirming', () => {
    const split = {
      refunds: [
        { method: 'CARD', label: 'Card', paid: '110.00', cashRounding: '0.00', refund: '110.00' },
        { method: 'CASH', label: 'Cash', paid: '50.03', cashRounding: '0.02', refund: '50.05' },
      ],
      storeCredit: '50.00',
    };
    expect(cancelSplitLines(split, '210.03', false)).toEqual([
      '$110.00 back by card',
      '$50.05 back by cash ($50.03 paid, rounded to 5¢)',
      '$50.00 to store credit',
    ]);
    expect(cancelSplitLines(split, '210.03', true)).toEqual(['$210.03 to store credit']);
  });
  it('a refund line, and ordinary lines unchanged', () => {
    const refund = line({
      action: 'REFUND_GIVEN',
      approvedBy: null,
      details: { refund: '$500.00 to card' },
    });
    expect(historyTitle(refund)).toBe('Refund');
    expect(historyDetails(refund)).toBe('$500.00 to card');
    const paid = line({ action: 'PAYMENT_RECEIVED', approvedBy: null, details: {} });
    expect(historyWho(paid)).toBe(' · Owner · PC-1');
  });
});
