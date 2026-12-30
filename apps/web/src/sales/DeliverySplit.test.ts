import { describe, expect, it } from 'vitest';
import { deliverySplit } from './DeliveriesPages';

const owed = [
  { invoiceNumber: 196, balanceDue: '946.90' },
  { invoiceNumber: 204, balanceDue: '68.14' },
];

describe('Mark delivered: the split shown before confirming (calculations §24)', () => {
  it('card pays both in full', () => {
    expect(deliverySplit(owed, 'CARD', '1015.04')).toEqual([
      'Invoice #196: $946.90 — paid in full',
      'Invoice #204: $68.14 — paid in full',
    ]);
  });
  it('cash: rounding once on the last invoice', () => {
    expect(deliverySplit(owed, 'CASH', '1015.05')).toEqual([
      'Invoice #196: $946.90 — paid in full',
      'Invoice #204: $68.14 (cash rounding +$0.01) — paid in full',
    ]);
    expect(deliverySplit(owed, 'CASH', '1020.00')).toContain('Change $4.95');
  });
  it('less than the total; more than the total; not valid yet', () => {
    expect(deliverySplit(owed, 'CARD', '500')).toEqual([
      'Invoice #196: $500.00 — $446.90 still due',
      'Invoice #204: $0.00 — $68.14 still due',
    ]);
    expect(deliverySplit(owed, 'CARD', '1100')).toContain("$84.96 to the customer's store credit");
    expect(deliverySplit(owed, 'CARD', '')).toBeNull();
    expect(deliverySplit(owed, 'NONE', '5')).toBeNull();
  });
  it('owner 2026-12-30: every invoice on the delivery is listed, also one already paid', () => {
    const three = [
      { invoiceNumber: 185, balanceDue: '0.00' },
      { invoiceNumber: 186, balanceDue: '807.24' },
      { invoiceNumber: 187, balanceDue: '156.45' },
    ];
    expect(deliverySplit(three, 'CARD', '800.00')).toEqual([
      'Invoice #185: $0.00 — paid in full',
      'Invoice #186: $800.00 — $7.24 still due',
      'Invoice #187: $0.00 — $156.45 still due',
    ]);
  });
});
