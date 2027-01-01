/**
 * The online demo (branch "demo", DEMO_MODE=true): the sample data on the first start, the demo
 * passwords from the environment (never the test passwords), "Reset demo data" for the Owner
 * only. With DEMO_MODE off there is no reset.
 */
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig, type AppConfig } from '../src/config.js';
import pg from 'pg';
import {
  demoShop,
  EMPTY_SHOP_KEEPS,
  emptyShop,
  migrateDemo,
  prepareDemo,
  restoreDemoLogos,
  SEED_TRANSACTION,
  wipeDemo,
  withSlowNetworkTransactions,
} from '../src/demo/demo-database.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createPrismaClient } from '../src/prisma/create-prisma-client.js';
import { APP_HEADER, MINUTE, signIn, startTestApp, type TestApp } from './support/app.js';
import { testDatabaseUrl, useOwnTestDatabase } from './support/test-database.js';

const sharedDatabase = testDatabaseUrl();
const PASSWORDS = {
  DEMO_OWNER_PASSWORD: 'Owner-demo-2026',
  DEMO_MANAGER_PASSWORD: 'Manager-demo-2026',
  DEMO_CASHIER_PASSWORD: 'Cashier-demo-2026',
};
let url = '';
let dataDir = '';
let config: AppConfig;
let prisma: PrismaClient;
let t: TestApp;

beforeAll(async () => {
  url = await useOwnTestDatabase('demo');
  // The demo migrates its own database from empty (as on Neon).
  await wipeDemo(url);
  dataDir = await mkdtemp(join(tmpdir(), 'hcf-demo-'));
  config = {
    ...loadConfig(),
    DATABASE_URL: url,
    DATA_DIR: dataDir,
    DEMO_MODE: 'true',
    ...PASSWORDS,
  };
  prisma = createPrismaClient(url);
  await prepareDemo(prisma, config);
  t = await startTestApp({ config: { DEMO_MODE: 'true', DATA_DIR: dataDir, ...PASSWORDS } });
}, 120_000);
async function sql(query: string): Promise<{ n?: number }[]> {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    return (await db.query<{ n?: number }>(query)).rows;
  } finally {
    await db.end();
  }
}

afterAll(async () => {
  await t?.close();
  await prisma?.$disconnect();
  await rm(dataDir, { recursive: true, force: true });
  process.env.DATABASE_URL = sharedDatabase;
});

describe('the online demo', () => {
  it('says it is the demo (for the banner), without signing in', async () => {
    const r = await t.browser().get('/api/demo');
    expect(r.body).toEqual({ demo: true, shop: 'sample' });
  });

  it('sign-in cookie: Secure through the tunnel (HTTPS), plain on http://localhost (this Mac only)', async () => {
    // As main.ts does in the demo: trust the one proxy in front (Tailscale Funnel / Render).
    (t.app.getHttpAdapter().getInstance() as { set: (k: string, v: number) => void }).set(
      'trust proxy',
      1,
    );
    const viaTunnel = await t
      .browser()
      .post('/api/auth/sign-in')
      .set(APP_HEADER)
      .set('X-Forwarded-Proto', 'https')
      .send({ username: 'ayesha', password: PASSWORDS.DEMO_CASHIER_PASSWORD, workstationId: null });
    expect(String(viaTunnel.headers['set-cookie'])).toMatch(/; Secure/);
    const local = t.browser();
    const r = await signIn(local, 'ayesha', PASSWORDS.DEMO_CASHIER_PASSWORD);
    expect(String(r.headers['set-cookie'])).not.toMatch(/; Secure/);
    expect((await local.get('/api/me')).status).toBe(200); // the browser keeps it: still signed in
    t.clock.advance(2 * MINUTE); // a fresh sign-in limit window for the next tests
  });

  it('starts with the sample data', async () => {
    expect(await prisma.product.findFirst({ where: { name: 'Modern Sofa Set' } })).not.toBeNull();
    expect(
      await prisma.product.findFirst({ where: { name: 'Ria Dining Collection' } }),
    ).not.toBeNull();
    expect(
      await prisma.customer.findFirst({ where: { firstName: 'Sarah', lastName: 'Thompson' } }),
    ).not.toBeNull();
    expect(await prisma.invoice.count()).toBeGreaterThan(0);
  });

  it('signs in owner / maria / ayesha only with the demo passwords; the test passwords never work', async () => {
    for (const [user, password] of [
      ['owner', PASSWORDS.DEMO_OWNER_PASSWORD],
      ['maria', PASSWORDS.DEMO_MANAGER_PASSWORD],
      ['ayesha', PASSWORDS.DEMO_CASHIER_PASSWORD],
    ] as const) {
      expect((await signIn(t.browser(), user, password)).status, user).toBe(200);
    }
    for (const [user, password] of [
      ['owner', 'owner123'],
      ['maria', 'maria123'],
      ['ayesha', 'ayesha123'],
      ['bilal', 'bilal123'],
    ] as const)
      expect((await signIn(t.browser(), user, password)).status, user).not.toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { username: 'bilal' } })).isActive).toBe(
      false,
    );
  });

  it('a second start changes nothing: no migration again, no second copy of the sample data', async () => {
    const invoices = await prisma.invoice.count();
    expect(await migrateDemo(url)).toBe(0);
    await prepareDemo(prisma, config);
    expect(await prisma.invoice.count()).toBe(invoices);
  });

  it('a password changed in Render works after the restart', async () => {
    const changed = { ...config, DEMO_CASHIER_PASSWORD: 'Cashier-changed-2026' };
    await prepareDemo(prisma, changed);
    expect((await signIn(t.browser(), 'ayesha', 'Cashier-changed-2026')).status).toBe(200);
    await prepareDemo(prisma, config);
    expect((await signIn(t.browser(), 'ayesha', PASSWORDS.DEMO_CASHIER_PASSWORD)).status).toBe(200);
  });

  it('a restart swaps old "[Postal code]" / "[GST number]" placeholders; typed details stay', async () => {
    await prisma.businessSettings.update({
      where: { id: 1 },
      data: {
        postalCode: '[Postal code]',
        gstNumber: '[GST number]',
        phone: null,
        email: 'typed@example.com',
      },
    });
    await prepareDemo(prisma, config);
    const s = await prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } });
    expect(s.postalCode).toBe('T2G 2L3');
    expect(s.gstNumber).toBe('721806610');
    expect(s.phone).toBe('403-481-1717');
    expect(s.email).toBe('typed@example.com');
  });

  it('puts the sample logos back after the host emptied its disk', async () => {
    await rm(join(dataDir, 'assets'), { recursive: true, force: true });
    await restoreDemoLogos(prisma, dataDir);
    const settings = await prisma.businessSettings.findUniqueOrThrow({
      where: { id: 1 },
      include: { logo: true },
    });
    await expect(
      access(join(dataDir, ...settings.logo!.storagePath.split(/[\\/]/))),
    ).resolves.toBeUndefined();
  });

  it('a logo uploaded in Settings whose file is gone: 404 (no 500), then the sample logo again', async () => {
    const gone = await prisma.asset.create({
      data: {
        fileName: 'logo-gone.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 10,
        sha256: 'f'.repeat(64),
        storagePath: 'assets/logo-gone.jpg',
      },
    });
    await prisma.businessSettings.update({ where: { id: 1 }, data: { logoAssetId: gone.id } });
    expect((await t.browser().get('/api/assets/logo')).status).toBe(404);

    await restoreDemoLogos(prisma, dataDir);
    const settings = await prisma.businessSettings.findUniqueOrThrow({
      where: { id: 1 },
      include: { logo: true },
    });
    expect(settings.logo!.id).not.toBe(gone.id);
    expect(settings.logo!.mimeType).toBe('image/svg+xml');
    const logo = await t.browser().get('/api/assets/logo');
    expect(logo.status).toBe(200);
    expect(logo.headers['content-type']).toMatch(/^image\/svg\+xml/);
  });

  it('far-away database: every seed transaction gets 10 minutes (the shop keeps its limits)', async () => {
    const $transaction = vi.fn().mockResolvedValue('done');
    const slow = withSlowNetworkTransactions({ $transaction } as unknown as PrismaClient);
    await slow.$transaction(() => Promise.resolve('x'), { timeout: 60_000 });
    expect($transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 600_000,
      maxWait: 30_000,
    });
    expect(SEED_TRANSACTION).toEqual({ maxWait: 30_000, timeout: 600_000 });
  });

  it('half-loaded sample data (a seed that was stopped) is thrown away and loaded again', async () => {
    await prisma.customer.create({ data: { firstName: 'Half', lastName: 'Loaded' } });
    await sql('DROP TABLE demo.sample_data'); // as if the seed had stopped before its end
    await prepareDemo(prisma, config);
    expect(await prisma.customer.findFirst({ where: { lastName: 'Loaded' } })).toBeNull();
    expect(await prisma.product.findFirst({ where: { name: 'Modern Sofa Set' } })).not.toBeNull();
  }, 120_000);

  it('a seed that fails leaves the database empty, and the next start loads it cleanly', async () => {
    await wipeDemo(url);
    await expect(
      prepareDemo(prisma, { ...config, DEMO_OWNER_PASSWORD: undefined }),
    ).rejects.toThrow(/DEMO_OWNER_PASSWORD/);
    const left = await sql(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'",
    );
    expect(left[0]?.n).toBe(0);
    await prepareDemo(prisma, config);
    expect(await prisma.product.findFirst({ where: { name: 'Modern Sofa Set' } })).not.toBeNull();
    expect((await signIn(t.browser(), 'maria', PASSWORDS.DEMO_MANAGER_PASSWORD)).status).toBe(200);
  }, 120_000);

  it('"Reset demo data": the Owner only; everything back to the sample data, everyone signed out', async () => {
    t.clock.advance(2 * MINUTE); // past the sign-in limit (10 a minute) of the tests above
    const cashier = t.browser();
    await signIn(cashier, 'ayesha', PASSWORDS.DEMO_CASHIER_PASSWORD);
    expect(
      (await cashier.post('/api/demo/reset').set(APP_HEADER).send({ shop: 'sample' })).status,
    ).toBe(403);

    // Something made in the demo …
    await prisma.customer.create({
      data: { firstName: 'Made', lastName: 'In demo', phone: '(403) 555-7777' },
    });
    const owner = t.browser();
    const s = await signIn(owner, 'owner', PASSWORDS.DEMO_OWNER_PASSWORD);
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    // Client 2027-01-01: the reset asks which shop; without a choice it is refused.
    expect((await owner.post('/api/demo/reset').set(APP_HEADER).send({})).status).toBe(400);
    const r = await owner.post('/api/demo/reset').set(APP_HEADER).send({ shop: 'sample' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // … is gone; the sample data and the demo passwords are back; the old session is over.
    expect(await prisma.customer.findFirst({ where: { lastName: 'In demo' } })).toBeNull();
    expect(await prisma.product.findFirst({ where: { name: 'Modern Sofa Set' } })).not.toBeNull();
    expect((await owner.get('/api/me')).status).toBe(401);
    expect((await signIn(t.browser(), 'owner', PASSWORDS.DEMO_OWNER_PASSWORD)).status).toBe(200);
  }, 120_000);
});

describe('empty shop (client 2027-01-01)', () => {
  /** Rows per table, for what must stay. */
  const count = async (table: string) =>
    Number((await sql(`SELECT count(*)::int AS n FROM "${table}"`))[0]!.n);

  it('keeps settings, logo, users, PINs, categories, tax, delivery people, services and terms; removes everything else; invoices from 786', async () => {
    // Something the Owner typed in Settings, and his own PIN, must survive.
    await prisma.businessSettings.update({ where: { id: 1 }, data: { phone: '403-555-0786' } });
    const before = {
      users: await count('User'),
      categories: await count('Category'),
      attributes: await count('CategoryAttribute'),
      taxRates: await count('TaxRate'),
      deliveryPeople: await count('DeliveryPerson'),
      services: await count('Service'),
      roles: await count('Role'),
      ownerPin: (await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).pinHash,
      terms: (await prisma.businessSettings.findUniqueOrThrow({ where: { id: 1 } }))
        .returnPolicyText,
    };
    expect(await count('Product')).toBeGreaterThan(0);
    expect(await count('Invoice')).toBeGreaterThan(0);

    const { emptied } = await emptyShop(url);
    // Every table is either kept or emptied: a new table must be put on one side on purpose.
    const all = (
      await sql(
        "SELECT c.relname AS n FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace WHERE ns.nspname = 'public' AND c.relkind = 'r'",
      )
    ).map((r) => String(r.n));
    expect([...emptied, ...EMPTY_SHOP_KEEPS].sort()).toEqual(all.sort());
    for (const t of [
      'Product',
      'Sku',
      'SetItem',
      'StockLevel',
      'StockMovement',
      'Customer',
      'Supplier',
      'Invoice',
      'Payment',
      'Estimate',
      'Quotation',
      'PurchaseOrder',
      'Delivery',
      'Expense',
      'Task',
      'CreditNote',
      'StoreCreditTransaction',
      'ActivityLog',
      'Session',
    ])
      expect(await count(t), t).toBe(0);

    const s = await prisma.businessSettings.findUniqueOrThrow({
      where: { id: 1 },
      include: { logo: true },
    });
    expect(s.phone).toBe('403-555-0786');
    expect(s.returnPolicyText).toBe(before.terms);
    expect(s.logo).not.toBeNull();
    expect(await count('Asset')).toBe(new Set([s.logoAssetId, s.printLogoAssetId]).size);
    expect(await count('User')).toBe(before.users);
    expect((await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })).pinHash).toBe(
      before.ownerPin,
    );
    expect(await count('Category')).toBe(before.categories);
    expect(await count('CategoryAttribute')).toBe(before.attributes);
    expect(await count('TaxRate')).toBe(before.taxRates);
    expect(await count('DeliveryPerson')).toBe(before.deliveryPeople);
    expect(await count('Service')).toBe(before.services);
    expect(await count('Role')).toBe(before.roles);
    const counters = await prisma.documentCounter.findMany();
    for (const c of counters) expect(c.nextNumber, c.key).toBe(c.key === 'INVOICE' ? 786 : 1);
    expect(await demoShop(url)).toBe('empty');
    expect((await t.browser().get('/api/demo')).body).toEqual({ demo: true, shop: 'empty' });
  });

  it('a restart or rebuild keeps the empty shop and what the client added: no sample data comes back', async () => {
    const mine = await prisma.customer.create({
      data: { firstName: 'Client', lastName: 'Own', phone: '(403) 555-0001' },
    });
    await prepareDemo(prisma, config);
    await prepareDemo(prisma, { ...config, DEMO_START: 'sample' });
    expect(await count('Product')).toBe(0);
    expect(await prisma.customer.findUnique({ where: { id: mine.id } })).not.toBeNull();
    expect(await demoShop(url)).toBe('empty');
    // The demo passwords still work.
    t.clock.advance(2 * MINUTE);
    expect((await signIn(t.browser(), 'owner', PASSWORDS.DEMO_OWNER_PASSWORD)).status).toBe(200);
  }, 120_000);

  it('"Reset demo data" → Empty shop: what the client added is removed, the settings come back, invoices from 786', async () => {
    t.clock.advance(2 * MINUTE);
    const owner = t.browser();
    await signIn(owner, 'owner', PASSWORDS.DEMO_OWNER_PASSWORD);
    const r = await owner.post('/api/demo/reset').set(APP_HEADER).send({ shop: 'empty' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await count('Customer')).toBe(0);
    expect(await count('Product')).toBe(0);
    expect(await count('Category')).toBeGreaterThan(0);
    expect(
      (await prisma.documentCounter.findUniqueOrThrow({ where: { key: 'INVOICE' } })).nextNumber,
    ).toBe(786);
    expect(await demoShop(url)).toBe('empty');
    expect((await owner.get('/api/me')).status).toBe(401);
  }, 120_000);

  it('first start with DEMO_START=empty: the empty shop straight away', async () => {
    await wipeDemo(url);
    await prepareDemo(prisma, { ...config, DEMO_START: 'empty' });
    expect(await count('Product')).toBe(0);
    expect(await count('User')).toBeGreaterThan(0);
    expect(await demoShop(url)).toBe('empty');
  }, 120_000);
});

describe('outside the demo (the shop install)', () => {
  it('there is no reset and no banner', async () => {
    const shop = await startTestApp({ config: { DEMO_MODE: 'false' } });
    try {
      expect((await shop.browser().get('/api/demo')).body).toEqual({ demo: false });
      const owner = shop.browser();
      await signIn(owner, 'owner', PASSWORDS.DEMO_OWNER_PASSWORD);
      expect((await owner.post('/api/demo/reset').set(APP_HEADER)).status).toBe(404);
    } finally {
      await shop.close();
    }
  });
});
