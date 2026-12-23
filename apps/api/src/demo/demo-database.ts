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
import { hashSecret } from '../auth/passwords.js';
import type { AppConfig } from '../config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { seedSample } from '../seed/sample.js';
import { DEMO_LOGO } from '../seed/demo-data.js';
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
>;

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
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await db.end();
  }
}

/** The sample data (as "pnpm db:seed"), then the demo passwords. Only on an empty database. */
export async function seedDemoIfEmpty(prisma: PrismaClient, config: DemoConfig): Promise<boolean> {
  if ((await prisma.user.count()) > 0) return false;
  // The sample-data seed refuses NODE_ENV=production (the shop's server); the demo is test data.
  await seedSample(
    prisma,
    { ...process.env, NODE_ENV: 'development', DATA_DIR: config.DATA_DIR },
    {
      dataDir: config.DATA_DIR,
    },
  );
  await setDemoPasswords(prisma, config);
  await deactivateOtherSampleUsers(prisma);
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
}

/** Every start: migrate, seed when empty (else set the demo passwords again), put the logos back. */
export async function prepareDemo(prisma: PrismaClient, config: DemoConfig): Promise<void> {
  await migrateDemo(config.DATABASE_URL);
  if (!(await seedDemoIfEmpty(prisma, config))) await setDemoPasswords(prisma, config);
  await restoreDemoLogos(prisma, config.DATA_DIR);
}

/** "Reset demo data": everything back to the sample data. */
export async function resetDemo(prisma: PrismaClient, config: DemoConfig): Promise<void> {
  await wipeDemo(config.DATABASE_URL);
  await prepareDemo(prisma, config);
}
