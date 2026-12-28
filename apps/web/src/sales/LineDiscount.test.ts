import { describe, expect, it } from 'vitest';
import type { Cart, CartLine } from './api';
import { apiCart, lineDiscount, lineDiscountText } from './lineDiscount';

const chair = (quantity: number, each: string | null, amount = '10.00'): CartLine => ({
  kind: 'ITEM',
  skuId: 'sku-chair',
  quantity,
  discount: { type: 'AMOUNT', value: amount },
  discountEach: each,
  fulfilment: 'PICKUP',
});

describe('"$ off each" on a cart line (client 2026-12-28)', () => {
  it('qty 2 × $10.00 each = 20.00 off', () => {
    expect(lineDiscount(chair(2, '10.00'), '129.00')).toEqual({ type: 'AMOUNT', value: '20.00' });
  });
  it('then "+" to qty 3 → 30.00 off', () => {
    expect(lineDiscount(chair(3, '10.00'), '129.00')).toEqual({ type: 'AMOUNT', value: '30.00' });
  });
  it('"$ off this line" stays 10.00 whatever the quantity', () => {
    expect(lineDiscount(chair(3, null), '129.00')).toEqual({ type: 'AMOUNT', value: '10.00' });
  });
  it('never more than the line: capped at quantity × unit price', () => {
    expect(lineDiscount(chair(2, '150.00'), '129.00')).toEqual({
      type: 'AMOUNT',
      value: '258.00',
    });
    // Not priced yet: each × quantity.
    expect(lineDiscount(chair(2, '150.00'))).toEqual({ type: 'AMOUNT', value: '300.00' });
  });
  it('the server gets a normal Amount discount, without the "each" field', () => {
    const cart: Cart = {
      customerId: null,
      lines: [chair(3, '10.00')],
      billDiscount: null,
      deliveryCharge: '0',
    };
    const sent = apiCart(cart, ['129.00']);
    expect(sent.lines[0]).toEqual({
      kind: 'ITEM',
      skuId: 'sku-chair',
      quantity: 3,
      discount: { type: 'AMOUNT', value: '30.00' },
      fulfilment: 'PICKUP',
    });
    expect(cart.lines[0]!.quantity).toBe(3); // the cart itself is not changed
    expect((cart.lines[0] as { discountEach?: string }).discountEach).toBe('10.00');
  });
  it('percent unchanged', () => {
    const l: CartLine = {
      kind: 'ITEM',
      skuId: 'sku-chair',
      quantity: 2,
      discount: { type: 'PERCENT', value: '10' },
      fulfilment: 'PICKUP',
    };
    expect(lineDiscount(l, '129.00')).toEqual({ type: 'PERCENT', value: '10' });
  });
  it('cart row text', () => {
    expect(lineDiscountText('10.00', '20.00')).toBe('Discount $10.00 each (−$20.00)');
    expect(lineDiscountText(null, '10.00')).toBe('Discount −$10.00');
  });
});
