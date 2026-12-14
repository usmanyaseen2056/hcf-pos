/**
 * The first-run wizard on a fresh install (base data only, no users): the first Owner is created
 * once, then signs in. Found missing by the Windows install smoke test (2026-12-12): the lock
 * query failed ("Failed to deserialize column of type 'void'") and no test covered it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requireBusiness } from '../src/settings/require-business.js';
import { APP_HEADER, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
let t: TestApp;

beforeAll(async () => {
  await useOwnTestDatabase('firstrun');
  t = await startTestApp({ demo: false });
});

afterAll(async () => {
  await t?.close();
  process.env.DATABASE_URL = sharedDatabase;
});

const owner = {
  fullName: 'Shop Owner',
  username: 'owner',
  password: 'Owner-pass-2026',
  workstationName: 'PC-1',
  business: {
    businessName: 'Home Comfort Furniture',
    addressLine: '1 Test Street',
    city: 'Calgary',
    province: 'AB',
    postalCode: 'T2X 0A1',
    gstNumber: '123456789 RT0001',
    phone: '403-555-0100',
    email: 'shop@example.com',
    website: 'www.example.com',
  },
  startingInvoiceNumber: 5001,
};

describe('first run', () => {
  it('no users yet: the wizard is shown', async () => {
    expect(await t.prisma.user.count()).toBe(0);
    const status = await t.browser().get('/api/setup/status').set(APP_HEADER);
    expect(status.status).toBe(200);
    // The number given to the installer is offered, to check or change.
    const counter = await t.prisma.documentCounter.findUniqueOrThrow({ where: { key: 'INVOICE' } });
    expect(status.body).toEqual({ needsSetup: true, nextInvoiceNumber: counter.nextNumber });
  });

  it('without the shop details a price says what to do, not "something went wrong"', async () => {
    await expect(requireBusiness(t.prisma)).rejects.toMatchObject({
      code: 'BUSINESS_DETAILS_FIRST',
    });
  });

  it('the GST number, address and postal code are required; nothing is saved without them', async () => {
    for (const key of ['gstNumber', 'addressLine', 'postalCode'] as const) {
      const r = await t
        .browser()
        .post('/api/setup/owner')
        .set(APP_HEADER)
        .send({ ...owner, business: { ...owner.business, [key]: ' ' } });
      expect(r.status, key).toBe(400);
    }
    expect(await t.prisma.user.count()).toBe(0);
  });

  it('creates the first Owner once; a second try is refused; the Owner signs in', async () => {
    const created = await t.browser().post('/api/setup/owner').set(APP_HEADER).send(owner);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const again = await t
      .browser()
      .post('/api/setup/owner')
      .set(APP_HEADER)
      .send({ ...owner, username: 'second' });
    expect(again.body.code).toBe('SETUP_ALREADY_DONE');
    const agent = t.browser();
    const signIn = await agent
      .post('/api/auth/sign-in')
      .set(APP_HEADER)
      .send({ username: 'owner', password: owner.password });
    expect(signIn.status).toBe(200);
    const me = await agent.get('/api/me').set(APP_HEADER);
    expect(me.body.user.fullName).toBe('Shop Owner');
    expect(me.body.permissions).toContain('SETTINGS_MANAGE');
    // The shop details and the first invoice number were saved with the Owner.
    const business = await agent.get('/api/settings/business').set(APP_HEADER);
    expect(business.body).toMatchObject({ ...owner.business, returnWindowDays: 14 });
    const counter = await t.prisma.documentCounter.findUniqueOrThrow({ where: { key: 'INVOICE' } });
    expect(counter.nextNumber).toBe(5001);
    const status = await t.browser().get('/api/setup/status').set(APP_HEADER);
    expect(status.body).toEqual({ needsSetup: false });
  });
});
