/** calculations.md §20 — service lines, with the exact numbers of the document. */
import { describe, expect, it } from 'vitest';
import {
  creditNote,
  documentTotals,
  money,
  priceReductionShares,
  serviceAmount,
  servicesKept,
  sum,
  type ServiceAmount,
} from './index.js';

const s = (amount: string, taxable = true): ServiceAmount => ({ amount, taxable });
const line = (lineGross: string, discountAmount = '0') => ({ lineGross, discountAmount });
const totals = (lines: string[], services: ServiceAmount[], deliveryCharge = '0') => {
  const t = documentTotals({
    lines: lines.map((l) => line(l)),
    services,
    deliveryCharge,
    taxRatePct: '5',
  });
  return [t.subtotal, t.taxableBase, t.taxTotal, t.total].map((x) => x.toFixed(2));
};
const fixed = (x: { toFixed(n: number): string }[]) => x.map((v) => v.toFixed(2));

/** Return these pieces of an invoice of products (one unit each) and services. */
const giveBack = (
  products: string[],
  services: ServiceAmount[],
  units: number[],
  extra: { refundServices?: boolean; delivery?: string; refundDelivery?: boolean } = {},
) => {
  const deliveryCharge = extra.delivery ?? '0';
  const shares = priceReductionShares(products, services);
  const t = documentTotals({
    lines: products.map((l) => line(l)),
    services,
    deliveryCharge,
    taxRatePct: '5',
  });
  const note = creditNote({
    invoice: {
      taxRatePct: '5',
      taxTotal: t.taxTotal,
      deliveryCharge,
      services: servicesKept(services, sum(shares)),
    },
    components: products.map((p, i) => ({
      allocatedAmount: money(p).minus(shares[i]!),
      quantity: 1,
      returnedQuantity: 0,
      refundedAmount: '0',
      returnQuantity: units[i]!,
    })),
    taxAlreadyCredited: '0',
    deliveryAlreadyRefunded: false,
    refundDelivery: extra.refundDelivery ?? false,
    ...(extra.refundServices ? { refundServices: true } : {}),
  });
  return fixed([note.subtotal, note.taxTotal, note.total]);
};

describe('§20 service lines', () => {
  it('quantity × price; the price may be negative', () => {
    expect(serviceAmount(2, '75').toFixed(2)).toBe('150.00');
    expect(serviceAmount(1, '-200').toFixed(2)).toBe('-200.00');
    expect(() => serviceAmount(0, '75')).toThrow();
    expect(() => serviceAmount(1, '1.005')).toThrow('whole cents');
  });

  it('20.1 Assembly alone', () => {
    expect(totals([], [s('75.00')])).toEqual(['75.00', '75.00', '3.75', '78.75']);
  });

  it('20.2 Milano + Assembly: GST once on both', () => {
    expect(totals(['1299.00'], [s('75.00')])).toEqual(['1374.00', '1374.00', '68.70', '1442.70']);
  });

  it('20.3 a service without GST stays out of the taxable subtotal', () => {
    expect(totals(['1299.00'], [s('75.00', false)])).toEqual([
      '1374.00',
      '1299.00',
      '64.95',
      '1438.95',
    ]);
    // Something without GST and a bigger taxable price taken off: GST is never below 0.
    expect(totals(['50.00'], [s('100.00', false), s('-80.00')])).toEqual([
      '70.00',
      '0.00',
      '0.00',
      '70.00',
    ]);
  });

  it('20.4 / 20.5 a price taken off: the returned sofa refunds exactly what was paid', () => {
    expect(totals(['1299.00'], [s('-200.00')])).toEqual(['1099.00', '1099.00', '54.95', '1153.95']);
    expect(giveBack(['1299.00'], [s('-200.00')], [1])).toEqual(['1099.00', '54.95', '1153.95']);
  });

  it('20.6 the sofa goes back, Assembly and its GST stay', () => {
    expect(giveBack(['1299.00'], [s('75.00')], [1])).toEqual(['1299.00', '64.95', '1363.95']);
    // Without GST on Assembly nothing is kept back.
    expect(giveBack(['1299.00'], [s('75.00', false)], [1])).toEqual([
      '1299.00',
      '64.95',
      '1363.95',
    ]);
    // With a delivery charge that also stays: 154.00 keeps 7.70 of the 72.65.
    expect(giveBack(['1299.00'], [s('75.00')], [1], { delivery: '79.00' })).toEqual([
      '1299.00',
      '64.95',
      '1363.95',
    ]);
  });

  it('20.7 the price taken off is shared over the products, to the cent', () => {
    const shares = priceReductionShares(['1299.00', '314.10'], [s('-200.00')]);
    expect(fixed(shares)).toEqual(['161.06', '38.94']);
    expect(fixed(priceReductionShares(['1299.00', '314.10'], [s('75.00')]))).toEqual([
      '0.00',
      '0.00',
    ]);
    expect(priceReductionShares([], [s('75.00'), s('-20.00')])).toEqual([]);
  });

  it('20.8 more taken off than the products: the services carry the rest', () => {
    const services = [s('60.00'), s('-100.00')];
    expect(totals(['50.00'], services)[0]).toBe('10.00');
    const shares = priceReductionShares(['50.00'], services);
    expect(fixed(shares)).toEqual(['50.00']);
    const kept = servicesKept(services, sum(shares));
    expect(fixed([kept.amount, kept.taxable])).toEqual(['10.00', '10.00']);
    // Nothing taxable is left when the part that stays has no GST.
    const mixed = servicesKept([s('60.00', false), s('-100.00')], '50.00');
    expect(fixed([mixed.amount, mixed.taxable])).toEqual(['10.00', '0.00']);
    const exempt = servicesKept([s('60.00'), s('-40.00', false)], '40.00');
    expect(fixed([exempt.amount, exempt.taxable])).toEqual(['60.00', '60.00']);
  });

  it('20.9 the total cannot go below $0, not even using the delivery charge', () => {
    expect(() => totals(['50.00'], [s('-50.01')])).toThrow('cannot go below $0');
    expect(() => totals(['50.00'], [s('-50.01')], '79.00')).toThrow('cannot go below $0');
    expect(totals(['50.00'], [s('-50.00')])[3]).toBe('0.00');
  });

  it('20.10 cancelling credits the whole invoice, also one with only services', () => {
    const all = { refundServices: true, refundDelivery: true };
    expect(giveBack(['1299.00'], [s('75.00')], [1], all)).toEqual(['1374.00', '68.70', '1442.70']);
    expect(giveBack([], [s('75.00')], [], all)).toEqual(['75.00', '3.75', '78.75']);
    // A service alone is never returned.
    expect(() => giveBack([], [s('75.00')], [])).toThrow('Choose something to return');
  });

  it('any mix: returning everything piece by piece plus what stays = the invoice', () => {
    for (const adj of ['-0.01', '-33.33', '-250.00', '40.00'])
      for (const taxable of [true, false]) {
        const products = ['129.00', '129.00', '349.99'];
        const services = [s('75.00'), s(adj, taxable)];
        const shares = priceReductionShares(products, services);
        const kept = servicesKept(services, sum(shares));
        const t = documentTotals({
          lines: products.map((p) => line(p)),
          services,
          deliveryCharge: '79.00',
          taxRatePct: '5',
        });
        let credited = money('0');
        let tax = money('0');
        products.forEach((_, k) => {
          const note = creditNote({
            invoice: {
              taxRatePct: '5',
              taxTotal: t.taxTotal,
              deliveryCharge: '79.00',
              services: kept,
            },
            components: products.map((p, i) => ({
              allocatedAmount: money(p).minus(shares[i]!),
              quantity: 1,
              returnedQuantity: i < k ? 1 : 0,
              refundedAmount: i < k ? money(p).minus(shares[i]!) : '0',
              returnQuantity: i === k ? 1 : 0,
            })),
            taxAlreadyCredited: tax,
            deliveryAlreadyRefunded: false,
          });
          tax = tax.plus(note.taxTotal);
          credited = credited.plus(note.total);
        });
        const stays = money('79.00').plus(kept.amount);
        const staysTax = t.taxTotal.minus(tax);
        expect(credited.plus(stays).plus(staysTax).toFixed(2)).toBe(t.total.toFixed(2));
        expect(staysTax.toFixed(2)).toBe(
          money('79.00').plus(kept.taxable).times('0.05').toDecimalPlaces(2).toFixed(2),
        );
      }
  });
});
