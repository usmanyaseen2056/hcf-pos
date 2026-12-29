/**
 * calculations.md §23 — "Edit order" (client 2026-12-29), exact numbers. The credit notes are the
 * §22 ones (tested there and in cancelPieces.test.ts); here: where their money goes.
 * Invoice 3.1: Milano 1,299.00 + Oslo 314.10; delivery 79.00; GST 84.61; total 1,776.71.
 * Taking Oslo off = credit 329.81 (§22.1). Oslo Oak 379.00 + GST 18.95 = 397.95 (§8.1).
 */
import { describe, expect, it } from 'vitest';
import type { PaymentMethod } from './cash.js';
import { CalculationError } from './errors.js';
import { documentTotals } from './totals.js';
import { orderEditMoney, type OrderEditSource } from './orderEdit.js';

const src = (credit: string, owing: string, left: [PaymentMethod, string][]): OrderEditSource => ({
  credit,
  owing,
  available: left.map(([method, amount]) => ({ method, amount })),
});
const show = (r: ReturnType<typeof orderEditMoney>) => ({
  sources: r.sources.map((s) => ({
    toBalance: s.toBalance.toFixed(2),
    used: s.used.toFixed(2),
    refunds: s.refund.refunds.map((x) => [
      x.method,
      x.refund.toFixed(2),
      x.cashRounding.toFixed(2),
    ]),
    storeCredit: s.refund.storeCredit.toFixed(2),
  })),
  creditUsed: r.creditUsed.toFixed(2),
  toPay: r.toPay.toFixed(2),
  backTotal: r.backTotal.toFixed(2),
});
const total = (gross: string) =>
  documentTotals({
    lines: [{ lineGross: gross, discountAmount: '0' }],
    deliveryCharge: '0',
    taxRatePct: '5',
  }).total.toFixed(2);

describe('calculations §23 — Edit order', () => {
  it('new invoices of the vectors: Oslo Oak 397.95, item 210.00, Oslo 329.81, re-sold 313.95', () => {
    expect([total('379.00'), total('200.00'), total('314.10'), total('299.00')]).toEqual([
      '397.95',
      '210.00',
      '329.81',
      '313.95',
    ]);
  });

  it('23.1 paid in full by card; Oslo Walnut → Oslo Oak: the credit pays, customer pays 68.14', () => {
    const r = orderEditMoney({
      sources: [src('329.81', '0', [['CARD', '1776.71']])],
      newTotal: '397.95',
    });
    expect(show(r)).toEqual({
      sources: [{ toBalance: '0.00', used: '329.81', refunds: [], storeCredit: '0.00' }],
      creditUsed: '329.81',
      toPay: '68.14',
      backTotal: '0.00',
    });
  });

  it('23.2 paid by card; Oslo off, item 200.00 on: new invoice paid by the credit, card 119.81 back', () => {
    const r = orderEditMoney({
      sources: [src('329.81', '0', [['CARD', '1776.71']])],
      newTotal: '210.00',
    });
    expect(show(r)).toEqual({
      sources: [
        {
          toBalance: '0.00',
          used: '210.00',
          refunds: [['CARD', '119.81', '0.00']],
          storeCredit: '0.00',
        },
      ],
      creditUsed: '210.00',
      toPay: '0.00',
      backTotal: '119.81',
    });
  });

  it('23.3 card deposit 500.00: the credit lowers the old balance first; the new invoice is due', () => {
    const r = orderEditMoney({
      sources: [src('329.81', '1276.71', [['CARD', '500.00']])],
      newTotal: '397.95',
    });
    expect(show(r)).toEqual({
      sources: [{ toBalance: '329.81', used: '0.00', refunds: [], storeCredit: '0.00' }],
      creditUsed: '0.00',
      toPay: '397.95',
      backTotal: '0.00',
    });
    // owing on the order: 1,276.71 − 329.81 + 397.95 = 1,344.85
  });

  it('23.4 paid in cash 1,776.70: 119.81 back in cash = 119.80, rounding −0.01', () => {
    const r = orderEditMoney({
      sources: [src('329.81', '0', [['CASH', '1776.70']])],
      newTotal: '210.00',
    });
    expect(show(r).sources[0]!.refunds).toEqual([['CASH', '119.80', '-0.01']]);
  });

  it('23.5 / 23.6 Finance sale: the credit pays the new invoice; what is left is store credit, exact', () => {
    const fin = src('329.81', '0', [['FINANCE', '1776.71']]);
    expect(show(orderEditMoney({ sources: [fin], newTotal: '397.95' })).toPay).toBe('68.14');
    expect(show(orderEditMoney({ sources: [fin], newTotal: '210.00' })).sources[0]).toEqual({
      toBalance: '0.00',
      used: '210.00',
      refunds: [],
      storeCredit: '119.81',
    });
  });

  it('23.7 only pieces taken off (no new invoice): all of it goes back as in §22', () => {
    const r = orderEditMoney({
      sources: [src('125.12', '0', [['CARD', '476.63']])],
      newTotal: '0',
    });
    expect(show(r).sources[0]!.refunds).toEqual([['CARD', '125.12', '0.00']]);
    expect(r.toPay.toFixed(2)).toBe('0.00');
  });

  it('23.8 only items added (no credit): the whole new invoice is to pay', () => {
    const r = orderEditMoney({ sources: [], newTotal: '329.81' });
    expect(show(r)).toEqual({
      sources: [],
      creditUsed: '0.00',
      toPay: '329.81',
      backTotal: '0.00',
    });
  });

  it('23.9 Oslo re-sold at 299.00: 313.95 paid by the credit, card 15.86 back', () => {
    const r = orderEditMoney({
      sources: [src('329.81', '0', [['CARD', '1776.71']])],
      newTotal: '313.95',
    });
    expect(show(r).sources[0]!.refunds).toEqual([['CARD', '15.86', '0.00']]);
  });

  it('23.11 two invoices of the order (oldest first); the Owner may keep the rest as store credit', () => {
    const sources = [
      src('329.81', '0', [['CARD', '1776.71']]),
      src('397.95', '68.14', [['STORE_CREDIT', '329.81']]),
    ];
    expect(show(orderEditMoney({ sources, newTotal: '500.00' }))).toEqual({
      sources: [
        { toBalance: '0.00', used: '329.81', refunds: [], storeCredit: '0.00' },
        { toBalance: '68.14', used: '170.19', refunds: [], storeCredit: '159.62' },
      ],
      creditUsed: '500.00',
      toPay: '0.00',
      backTotal: '159.62',
    });
    const owner = orderEditMoney({
      sources: [sources[0]!],
      newTotal: '210.00',
      allToStoreCredit: true,
    });
    expect(show(owner).sources[0]!.storeCredit).toBe('119.81');
    // Paid with value from a Finance sale (owner Q5): that invoice gives back store credit only.
    const locked = { ...sources[0]!, allToStoreCredit: true };
    expect(show(orderEditMoney({ sources: [locked], newTotal: '210.00' })).sources[0]).toEqual({
      toBalance: '0.00',
      used: '210.00',
      refunds: [],
      storeCredit: '119.81',
    });
  });

  it('refuses negative amounts', () => {
    expect(() => orderEditMoney({ sources: [], newTotal: '-1' })).toThrow(CalculationError);
    expect(() => orderEditMoney({ sources: [src('-1', '0', [])], newTotal: '0' })).toThrow(
      CalculationError,
    );
  });
});
