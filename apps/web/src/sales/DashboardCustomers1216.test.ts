import { describe, expect, it } from 'vitest';
import { deliveryWhen } from '../pages/DashboardPage';
import type { Address, DeliveryRow } from './api';
import { addressCell } from './CustomersPage';

const home: Address = {
  label: 'Home',
  line1: '12 Elm St SW',
  line2: null,
  city: 'Calgary',
  province: 'AB',
  postalCode: 'T2T 1A1',
  isDefault: false,
};

describe('Customers list: Address column', () => {
  it('no address shows a dash', () => {
    expect(addressCell([])).toBe('—');
  });
  it('one address on one line', () => {
    expect(addressCell([home])).toBe('12 Elm St SW, Calgary, T2T 1A1');
    expect(addressCell([{ ...home, text: '12 Elm St SW, Calgary AB T2T 1A1' }])).toBe(
      '12 Elm St SW, Calgary AB T2T 1A1',
    );
  });
  it('the main address first, "+N" for the others', () => {
    const shop = { ...home, label: 'Work', line1: '5 Bay Rd', line2: 'Unit 4', isDefault: true };
    expect(addressCell([home, shop])).toBe('5 Bay Rd, Unit 4, Calgary, T2T 1A1 +1');
    expect(addressCell([home, { ...home }, { ...home }])).toBe('12 Elm St SW, Calgary, T2T 1A1 +2');
  });
});

describe('Dashboard: when a delivery is', () => {
  const d = {
    type: 'DELIVERY',
    date: '2026-12-16',
    windowStart: '10:00',
    windowEnd: '12:00',
    deliveryPerson: { id: 'p', name: 'Ali R.', kind: 'IN_HOUSE' },
  } as DeliveryRow;
  it('delivery: time window and driver', () => {
    expect(deliveryWhen(d)).toBe('Delivery · 10:00–12:00 · Ali R.');
    expect(deliveryWhen(d, true)).toBe('2026-12-16 · Delivery · 10:00–12:00 · Ali R.');
  });
  it('no time and no driver yet are said plainly; a pickup has no driver', () => {
    const bare = { ...d, windowStart: null, windowEnd: null, deliveryPerson: null };
    expect(deliveryWhen(bare)).toBe('Delivery · no time set · no driver yet');
    expect(deliveryWhen({ ...bare, type: 'PICKUP' })).toBe('Pickup · no time set');
  });
});
