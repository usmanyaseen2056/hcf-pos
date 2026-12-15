import { describe, expect, it } from 'vitest';
import { firstRunProblem, type FirstRunValues } from './FirstRunScreen';

const good: FirstRunValues = {
  fullName: 'Shop Owner',
  username: 'owner',
  password: 'Owner-pass-2026',
  workstationName: 'PC-1',
  businessName: 'Home Comfort Furniture',
  gstNumber: '123456789 RT0001',
  addressLine: '1 Test Street',
  city: 'Calgary',
  province: 'AB',
  postalCode: 'T2X 0A1',
  phone: '',
  email: '',
  website: '',
  startingInvoiceNumber: '185',
};

describe('first-run setup', () => {
  it('phone, email and website may be empty', () => expect(firstRunProblem(good)).toBeNull());
  it('names everything that is missing', () =>
    expect(firstRunProblem({ ...good, gstNumber: ' ', postalCode: '' })).toBe(
      'Please fill in: GST registration number, Postal code.',
    ));
  it.each(['0', '', '18.5', 'abc'])('refuses "%s" as the first invoice number', (n) =>
    expect(firstRunProblem({ ...good, startingInvoiceNumber: n })).toMatch(/invoice number/),
  );
});
