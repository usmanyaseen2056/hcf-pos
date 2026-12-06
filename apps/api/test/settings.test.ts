import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_HEADER, signIn, startTestApp, type TestApp } from './support/app.js';

let t: TestApp;
let owner: ReturnType<TestApp['browser']>;

beforeAll(async () => {
  t = await startTestApp({ config: { DATA_DIR: `${process.cwd()}/test-data` } });
  owner = t.browser();
  await signIn(owner, 'owner', 'owner123');
});
afterAll(async () => {
  await t.close();
});

const business = {
  businessName: 'Home Comfort Furniture',
  addressLine: '4504 1 St SE',
  city: 'Calgary',
  province: 'AB',
  postalCode: '[Postal code]',
  phone: null,
  email: null,
  gstNumber: '123456789 RT0001',
  returnPolicyText: 'Returns within 2 days.',
  thankYouText: 'Thank you!',
  timeZone: 'America/Edmonton',
};

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const upload = (bytes: Buffer, name: string) =>
  owner.post('/api/settings/logo').set(APP_HEADER).attach('logo', bytes, name);

describe('Business & invoice', () => {
  it('saves the business details and logs who changed what (before → after)', async () => {
    expect((await owner.put('/api/settings/business').set(APP_HEADER).send(business)).status).toBe(
      200,
    );
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'SETTINGS_CHANGED', entityType: 'BusinessSettings' },
      orderBy: { id: 'desc' },
    });
    expect(log.details).toMatchObject({
      section: 'Business & invoice',
      changes: { gstNumber: ['[GST number]', '123456789 RT0001'] },
    });
    expect(log.userId).toBe(
      (await t.prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).id,
    );
  });

  it('shows the next document numbers read-only', async () => {
    const res = await owner.get('/api/settings/counters');
    expect(res.body).toEqual(
      expect.arrayContaining([
        { key: 'QUOTATION', next: expect.stringMatching(/^Q-\d+$/) as string },
      ]),
    );
  });

  it('accepts a PNG logo and serves it as an image with a no-scripts policy', async () => {
    expect((await upload(PNG, 'logo.png')).status).toBe(201);
    const res = await t.browser().get('/api/assets/logo');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('accepts JPG and plain SVG; refuses unsafe SVG, other files and files over 2 MB', async () => {
    expect((await upload(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), 'logo.jpg')).status).toBe(
      201,
    );
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#C9A55C"/></svg>';
    expect((await upload(Buffer.from(svg), 'logo.svg')).status).toBe(201);
    expect((await t.browser().get('/api/assets/logo')).headers['content-type']).toContain(
      'image/svg+xml',
    );

    for (const bad of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><p>hi</p></foreignObject></svg>',
    ]) {
      const res = await upload(Buffer.from(bad), 'logo.svg');
      expect(res.status, bad).toBe(400);
      expect(res.body.code).toBe('LOGO_NOT_ALLOWED');
    }
    expect((await upload(Buffer.from('GIF89a....'), 'logo.gif')).body.code).toBe(
      'LOGO_NOT_ALLOWED',
    );
    const huge = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);
    expect((await upload(huge, 'big.png')).status).toBe(413);
  });
});

describe('Tax, Discounts & profit, Delivery people', () => {
  it('adds a GST rate from a future date; the old rate ends the day before; past dates are refused', async () => {
    expect(
      (
        await owner
          .post('/api/settings/tax-rates')
          .set(APP_HEADER)
          .send({ ratePct: '6', effectiveFrom: '2020-01-01' })
      ).body.code,
    ).toBe('RATE_IN_THE_PAST');
    expect(
      (
        await owner
          .post('/api/settings/tax-rates')
          .set(APP_HEADER)
          .send({ ratePct: '6', effectiveFrom: '2027-01-01' })
      ).status,
    ).toBe(201);
    const rates = (await owner.get('/api/settings/tax-rates')).body as {
      ratePct: string;
      effectiveFrom: string;
      effectiveTo: string | null;
    }[];
    expect(rates[0]).toMatchObject({
      ratePct: '6.0000',
      effectiveFrom: '2027-01-01',
      effectiveTo: null,
    });
    expect(rates[1]).toMatchObject({
      ratePct: '5.0000',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-12-31',
    });
    expect(
      await t.prisma.activityLog.count({ where: { action: 'TAX_RATE_ADDED' } }),
    ).toBeGreaterThanOrEqual(1);
  });

  it('saves the minimum profit and below-floor action, logged', async () => {
    const res = await owner
      .put('/api/settings/discounts')
      .set(APP_HEADER)
      .send({ minProfitPct: '18', belowFloorAction: 'BLOCK' });
    expect(res.status).toBe(200);
    expect((await owner.get('/api/settings/discounts')).body).toEqual({
      minProfitPct: '18.00',
      belowFloorAction: 'BLOCK',
      belowFloorApprover: 'OWNER_ONLY', // not sent: unchanged (default Owner only)
    });
    const log = await t.prisma.activityLog.findFirstOrThrow({
      where: { action: 'SETTINGS_CHANGED' },
      orderBy: { id: 'desc' },
    });
    expect(log.details).toMatchObject({
      section: 'Discounts & profit',
      changes: { minProfitPct: ['15.00', '18.00'] },
    });
  });

  it('adds and edits delivery people (never deleted, made inactive)', async () => {
    expect(
      (
        await owner.post('/api/settings/delivery-people').set(APP_HEADER).send({
          name: 'Omar K.',
          phone: null,
          kind: 'IN_HOUSE',
          defaultPay: '55.00',
          isActive: true,
        })
      ).status,
    ).toBe(201);
    const people = (await owner.get('/api/settings/delivery-people')).body as {
      id: string;
      name: string;
    }[];
    const omar = people.find((p) => p.name === 'Omar K.')!;
    expect(
      (
        await owner.put(`/api/settings/delivery-people/${omar.id}`).set(APP_HEADER).send({
          name: 'Omar K.',
          phone: null,
          kind: 'IN_HOUSE',
          defaultPay: '55.00',
          isActive: false,
        })
      ).status,
    ).toBe(200);
    expect(
      await t.prisma.activityLog.count({
        where: { action: 'DELIVERY_PERSON_UPDATED', entityId: omar.id },
      }),
    ).toBe(1);
  });

  it('the sign-in screen gets the business name and time zone without signing in', async () => {
    const res = await t.browser().get('/api/settings/public');
    expect(res.body).toMatchObject({
      businessName: 'Home Comfort Furniture',
      timeZone: 'America/Edmonton',
    });
  });
});
