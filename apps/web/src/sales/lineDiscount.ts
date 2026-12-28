/**
 * "$ off each" on a cart line (client 2026-12-28). The spec's line discount (calculations §1) is
 * one amount for the whole line; the cart keeps the amount off one unit and sends
 *   discount = AMOUNT round2(each × quantity), at most lineGross (round2(unitPrice × quantity)),
 * so adding a chair adds its discount too. Discount limits and PIN checks run on that final amount
 * on the server. Nothing new is stored.
 */
import { formatMoney, money, round2 } from '@hcf/core';
import type { Cart, CartLine, Discount } from './api';

/** The discount sent for a line; `unitPrice` (last priced) caps it at the line's price. */
export function lineDiscount(line: CartLine, unitPrice?: string): Discount {
  if (line.kind === 'SERVICE' || !line.discountEach) return line.discount;
  let off = round2(money(line.discountEach).times(line.quantity));
  if (unitPrice !== undefined) {
    const gross = round2(money(unitPrice).times(line.quantity));
    if (off.greaterThan(gross)) off = gross;
  }
  return off.greaterThan(0) ? { type: 'AMOUNT', value: off.toFixed(2) } : null;
}

/** The cart as the server reads it: "$ off each" turned into the line's Amount discount. */
export function apiCart(cart: Cart, unitPrices: readonly (string | undefined)[] = []): Cart {
  return {
    ...cart,
    lines: cart.lines.map((l, i) => {
      if (l.kind === 'SERVICE') return l;
      const sent: CartLine = { ...l, discount: lineDiscount(l, unitPrices[i]) };
      delete sent.discountEach; // the server does not know it
      return sent;
    }),
  };
}

/** "Discount $10.00 each (−$20.00)" or "Discount −$10.00". */
export function lineDiscountText(each: string | null | undefined, off: string): string {
  const total = `−${formatMoney(off)}`;
  return each ? `Discount ${formatMoney(each)} each (${total})` : `Discount ${total}`;
}
