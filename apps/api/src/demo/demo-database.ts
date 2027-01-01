/**
 * The online demo's database (DEMO_MODE=true only): migrations, the sample data on first start,
 * the demo passwords, and "Reset demo data". Never used by the shop's install.
 *
 * Migrations: the same SQL files as the shop's install, applied in order; the ones done are listed
 * in demo.migrations, so a new release adds only its new ones. Reset: schema "public" is dropped
 * and made again (the no-delete rules forbid emptying money tables any other way), then migrated
 * and seeded as on the first start.
 */
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { readAssetIfPresent, saveAsset } from '../assets/asset-store.js';
import { hashSecret } from '../auth/passwords.js';
import type { AppConfig } from '../config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { seedSample } from '../seed/sample.js';
import { fillBusinessPlaceholders } from '../seed/business-placeholders.js';
import { DEMO_LOGO } from '../seed/demo-data.js';
import { checkLogo } from '../settings/logo.js';
import { DEMO_SIGN_INS } from './demo-config.js';

const MIGRATIONS_DIR = new URL('../../prisma/migrations/', import.meta.url);
const BRAND_DIR = new URL('../../seed-assets/brand/', import.meta.url);

type DemoConfig = Pick<
  AppConfig,
  | 'DATABASE_URL'
  | 'DATA_DIR'
  | 'DEMO_OWNER_PASSWORD'
  | 'DEMO_MANAGER_PASSWORD'
  | 'DEMO_CASHIER_PASSWORD'
> &
  Partial<Pick<AppConfig, 'DEMO_START'>>;

/** What the demo shop holds: the sample shop, or an empty shop the client fills himself. */
export type DemoShop = 'sample' | 'empty';

/**
 * "Empty shop" (client 2027-01-01) keeps these tables: business settings + logo, users, roles,
 * permissions, PINs, categories, tax, locations, delivery companies / drivers, services, finance
 * companies, expense categories, backup settings, document counters (restarted). Every other
 * table — products, SKUs, sets, stock, customers, suppliers, sales, payments, purchases,
 * deliveries, expenses, tasks, the activity log and sign-in sessions — is emptied.
 */
export const EMPTY_SHOP_KEEPS = [
  'Asset', // only the business logos are kept (the rest is deleted)
  'BackupJob',
  'BackupSettings',
  'BusinessSettings',
  'Category',
  'CategoryAttribute',
  'DeliveryPerson',
  'DocumentCounter',
  'DriveConnection',
  'DriveFile',
  'ExpenseCategory',
  'FinanceCompany',
  'Location',
  'Permission',
  'Role',
  'RolePermission',
  'Service',
  'TaxCategory',
  'TaxRate',
  'User',
  'UserPermission',
  'Workstation',
] as const;

/** Empty shop: invoices go on from 786 (client 2027-01-01); every other document from 1. */
export const EMPTY_SHOP_INVOICE_START = 786;

async function migrationFolders(): Promise<string[]> {
  return (await readdir(MIGRATIONS_DIR, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

/** Apply the migrations not done yet. Returns how many were applied. */
export async function migrateDemo(url: string): Promise<number> {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await db.query('CREATE SCHEMA IF NOT EXISTS demo');
    await db.query(
      'CREATE TABLE IF NOT EXISTS demo.migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const done = new Set(
      (await db.query<{ name: string }>('SELECT name FROM demo.migrations')).rows.map(
        (r) => r.name,
      ),
    );
    let applied = 0;
    for (const folder of await migrationFolders()) {
      if (done.has(folder)) continue;
      const sql = await readFile(new URL(`${folder}/migration.sql`, MIGRATIONS_DIR), 'utf8');
      await db.query('BEGIN');
      try {
        await db.query(sql);
        await db.query('INSERT INTO demo.migrations (name) VALUES ($1)', [folder]);
        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK');
        throw new Error(`Demo migration ${folder} failed: ${String(error)}`, { cause: error });
      }
      applied++;
    }
    return applied;
  } finally {
    await db.end();
  }
}

/** Empty the demo: drop schema "public" (all shop tables) and forget its migrations. */
export async function wipeDemo(url: string): Promise<void> {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query('DROP SCHEMA IF EXISTS public CASCADE');
    await db.query('CREATE SCHEMA public');
    await db.query('CREATE SCHEMA IF NOT EXISTS demo');
    await db.query('DROP TABLE IF EXISTS demo.migrations');
    await db.query('DROP TABLE IF EXISTS demo.sample_data');
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await db.end();
  }
}

/**
 * The demo database may be far away (Neon in another country from the demo's computer: ~400 ms a
 * round trip). The sample-data seed sends thousands of small queries inside transactions with
 * limits meant for the shop's own PC (60 s and less). For the seed only, every transaction gets
 * 10 minutes (and may wait 30 s for a connection). The shop's install never uses this.
 */
export const SEED_TRANSACTION = { maxWait: 30_000, timeout: 600_000 } as const;

export function withSlowNetworkTransactions(prisma: PrismaClient): PrismaClient {
  return new Proxy(prisma, {
    get(target, key) {
      if (key === '$transaction') {
        return (work: unknown, options?: Record<string, unknown>) =>
          typeof work === 'function'
            ? target.$transaction(work as Parameters<PrismaClient['$transaction']>[0], {
                ...options,
                ...SEED_TRANSACTION,
              })
            : target.$transaction(work as never, options);
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

/** demo.sample_data has one row once the whole sample data is in (written last). */
async function sampleDataLoaded(url: string): Promise<boolean> {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    const r = await db.query<{ t: string | null }>("SELECT to_regclass('demo.sample_data') AS t");
    if (!r.rows[0]?.t) return false;
    return ((await db.query('SELECT 1 FROM demo.sample_data')).rowCount ?? 0) > 0;
  } finally {
    await db.end();
  }
}

async function markSampleDataLoaded(url: string): Promise<void> {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await db.query(
      'CREATE TABLE IF NOT EXISTS demo.sample_data (loaded_at timestamptz NOT NULL DEFAULT now())',
    );
    await db.query(
      "ALTER TABLE demo.sample_data ADD COLUMN IF NOT EXISTS shop text NOT NULL DEFAULT 'sample'",
    );
    await db.query('INSERT INTO demo.sample_data DEFAULT VALUES');
  } finally {
    await db.end();
  }
}

/** The demo shop as last set up: "sample" or "empty" (null before the first start). */
export async function demoShop(url: string): Promise<DemoShop | null> {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    const r = await db.query<{ t: string | null }>("SELECT to_regclass('demo.sample_data') AS t");
    if (!r.rows[0]?.t) return null;
    const col = await db.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = 'demo' AND table_name = 'sample_data' AND column_name = 'shop'",
    );
    if (!col.rowCount) return 'sample';
    const row = await db.query<{ shop: DemoShop }>(
      'SELECT shop FROM demo.sample_data ORDER BY loaded_at DESC LIMIT 1',
    );
    return row.rows[0]?.shop ?? null;
  } finally {
    await db.end();
  }
}

/**
 * Empty shop (client 2027-01-01): every table not in EMPTY_SHOP_KEEPS is emptied in one
 * transaction, logos excepted all files' rows go, invoices restart at 786 and the other documents
 * at 1. Demo only: the no-delete rules are switched off for this transaction alone
 * (session_replication_role), while PostgreSQL still refuses to empty a table that a kept table
 * points at — so nothing kept can lose a link. Everyone is signed out (sessions go too).
 */
export async function emptyShop(url: string): Promise<{ emptied: string[] }> {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    const tables = (
      await db.query<{ name: string }>(
        "SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations' ORDER BY 1",
      )
    ).rows.map((r) => r.name);
    const keep = new Set<string>(EMPTY_SHOP_KEEPS);
    const emptied = tables.filter((t) => !keep.has(t));
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL session_replication_role = replica');
      await db.query(`TRUNCATE ${emptied.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY`);
      await db.query(
        'DELETE FROM "Asset" a WHERE NOT EXISTS (SELECT 1 FROM "BusinessSettings" s WHERE a.id IN (s."logoAssetId", s."printLogoAssetId"))',
      );
      await db.query(
        `UPDATE "DocumentCounter" SET "nextNumber" = CASE WHEN key = 'INVOICE' THEN $1::int ELSE 1 END`,
        [EMPTY_SHOP_INVOICE_START],
      );
      await db.query(
        'CREATE TABLE IF NOT EXISTS demo.sample_data (loaded_at timestamptz NOT NULL DEFAULT now())',
      );
      await db.query(
        "ALTER TABLE demo.sample_data ADD COLUMN IF NOT EXISTS shop text NOT NULL DEFAULT 'sample'",
      );
      await db.query("INSERT INTO demo.sample_data (shop) VALUES ('empty')");
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
    log(
      `Empty shop: ${emptied.length} tables emptied; invoices start at ${EMPTY_SHOP_INVOICE_START}.`,
    );
    return { emptied };
  } finally {
    await db.end();
  }
}

const log = (message: string) => console.log(`[demo] ${message}`);

/**
 * The sample data (as "pnpm db:seed"), then the demo passwords, unless it is all in already.
 * Half-loaded data (a seed that failed or was stopped) is thrown away first, and a seed that fails
 * empties the database again, so the next start begins from scratch.
 */
export async function seedDemoIfEmpty(prisma: PrismaClient, config: DemoConfig): Promise<boolean> {
  const url = config.DATABASE_URL;
  if (await sampleDataLoaded(url)) return false;
  if ((await prisma.user.count()) > 0) {
    log('Sample data was only half loaded: starting again from an empty database.');
    await wipeDemo(url);
    await migrateDemo(url);
  }
  log('Loading sample data… this can take a few minutes.');
  const started = Date.now();
  const timer = setInterval(
    () => log(`Still loading sample data… ${Math.round((Date.now() - started) / 1000)} s`),
    30_000,
  );
  try {
    // The sample-data seed refuses NODE_ENV=production (the shop's server); the demo is test data.
    await seedSample(
      withSlowNetworkTransactions(prisma),
      { ...process.env, NODE_ENV: 'development', DATA_DIR: config.DATA_DIR },
      { dataDir: config.DATA_DIR },
    );
    await setDemoPasswords(prisma, config);
    await deactivateOtherSampleUsers(prisma);
    await markSampleDataLoaded(url);
  } catch (error) {
    log('Loading the sample data failed: emptying the database so the next start tries again.');
    await wipeDemo(url).catch(() => undefined);
    throw error;
  } finally {
    clearInterval(timer);
  }
  log(`Sample data loaded in ${Math.round((Date.now() - started) / 1000)} s.`);
  return true;
}

/**
 * owner / maria / ayesha get the passwords from the environment (never the test passwords).
 * On every start, so a password changed in Render works after its restart.
 */
export async function setDemoPasswords(prisma: PrismaClient, config: DemoConfig): Promise<void> {
  for (const { username, variable } of DEMO_SIGN_INS) {
    const password = config[variable];
    if (!password) throw new Error(`${variable} is missing.`);
    await prisma.user.update({
      where: { username },
      data: {
        passwordHash: await hashSecret(password),
        mustChangePassword: false,
        failedLoginCount: 0,
        lockedUntil: null,
        isActive: true,
      },
    });
  }
}

/** The other sample users (bilal …) are switched off, with a random password. Seed only. */
async function deactivateOtherSampleUsers(prisma: PrismaClient): Promise<void> {
  const keep = DEMO_SIGN_INS.map((s) => s.username);
  const others = await prisma.user.findMany({ where: { username: { notIn: keep } } });
  for (const u of others)
    await prisma.user.update({
      where: { id: u.id },
      data: { isActive: false, passwordHash: await hashSecret(randomBytes(24).toString('hex')) },
    });
}

/**
 * The free host's disk is emptied on every restart: put the sample logos back where their Asset
 * rows say they are (uploaded photos are lost on a restart; the demo says so in DEMO-DEPLOY.md).
 */
export async function restoreDemoLogos(prisma: PrismaClient, dataDir: string): Promise<void> {
  for (const file of [DEMO_LOGO.screen, DEMO_LOGO.print]) {
    const bytes = await readFile(new URL(file, BRAND_DIR));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    for (const asset of await prisma.asset.findMany({ where: { sha256 } })) {
      const path = join(dataDir, ...asset.storagePath.split(/[\\/]/));
      const missing = await access(path).then(
        () => false,
        () => true,
      );
      if (!missing) continue;
      await mkdir(join(path, '..'), { recursive: true });
      await writeFile(path, bytes);
    }
  }
  // A logo uploaded in Settings whose file is gone (the demo app was rebuilt without its data
  // folder) would answer 500: the sample logo takes its place again (client 2026-12-31).
  const settings = await prisma.businessSettings.findUnique({
    where: { id: 1 },
    include: { logo: true, printLogo: true },
  });
  if (!settings) return;
  const lost = async (asset: { storagePath: string } | null) =>
    !!asset && !(await readAssetIfPresent(dataDir, asset.storagePath));
  for (const [kind, file, field, prefix] of [
    [settings.logo, DEMO_LOGO.screen, 'logoAssetId', 'logo'],
    [settings.printLogo, DEMO_LOGO.print, 'printLogoAssetId', 'print-logo'],
  ] as const) {
    if (!(await lost(kind))) continue;
    const bytes = await readFile(new URL(file, BRAND_DIR));
    await prisma.$transaction(async (tx) => {
      const asset = await saveAsset(tx, dataDir, bytes, checkLogo(bytes), prefix);
      await tx.businessSettings.update({ where: { id: 1 }, data: { [field]: asset.id } });
    });
    log(`The ${prefix} file was missing: the sample logo is back.`);
  }
}

/**
 * Every start: migrate; only on the very first start (an empty database) load the sample shop —
 * and empty it again when DEMO_START=empty; else set the demo passwords again. The client's data
 * is never replaced on a restart or rebuild (client 2027-01-01). Then swap old business
 * placeholders for the confirmed details (never what was typed in Settings), put the logos back.
 */
export async function prepareDemo(
  prisma: PrismaClient,
  config: DemoConfig,
  shop: DemoShop = config.DEMO_START ?? 'sample',
): Promise<void> {
  await migrateDemo(config.DATABASE_URL);
  if (await seedDemoIfEmpty(prisma, config)) {
    if (shop === 'empty') await emptyShop(config.DATABASE_URL);
  } else await setDemoPasswords(prisma, config);
  const filled = await fillBusinessPlaceholders(prisma);
  if (filled.length > 0) log(`Business details filled in: ${filled.join(', ')}.`);
  await restoreDemoLogos(prisma, config.DATA_DIR);
}

/**
 * "Reset demo data": everything the client added goes, then the sample shop or an empty shop
 * (the client chooses, 2027-01-01). Settings go back to the sample settings.
 */
export async function resetDemo(
  prisma: PrismaClient,
  config: DemoConfig,
  shop: DemoShop,
): Promise<void> {
  await wipeDemo(config.DATABASE_URL);
  await prepareDemo(prisma, config, shop);
}
