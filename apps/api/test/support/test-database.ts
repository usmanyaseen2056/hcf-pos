/**
 * The API's database tests use their OWN database, never the one with your sample data:
 * the development database name + "_test" (hcf_pos → hcf_pos_test), or TEST_DATABASE_URL.
 *
 * It is dropped and recreated at the start of every test run, then all migrations are applied.
 * That lets tests commit real data on several connections (document numbers, locking) while the
 * no-delete rules never get in the way of clean-up.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';

const ROOT_ENV = new URL('../../../../.env', import.meta.url);
const MIGRATIONS_DIR = new URL('../../prisma/migrations/', import.meta.url);

function loadRootEnv(): void {
  if (!process.env.DATABASE_URL && existsSync(ROOT_ENV)) process.loadEnvFile(ROOT_ENV);
}

/** Throw-away databases: "_test" for the API tests, "_e2e" for the browser tests. */
export type ThrowAwaySuffix = '_test' | '_e2e';

/** postgresql://…/hcf_pos → postgresql://…/hcf_pos_test (or …_e2e) */
export function throwAwayDatabaseUrl(suffix: ThrowAwaySuffix, override?: string): string {
  loadRootEnv();
  if (override) return override;
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL is missing. Copy .env.example to .env.');
  const url = new URL(base);
  const name = url.pathname.slice(1);
  if (!name.endsWith(suffix)) url.pathname = `/${name}${suffix}`;
  return url.toString();
}

export function testDatabaseUrl(): string {
  return throwAwayDatabaseUrl('_test', process.env.TEST_DATABASE_URL);
}

function databaseName(url: string, suffix: ThrowAwaySuffix): string {
  const name = new URL(url).pathname.slice(1);
  // Safety: only ever drop a database whose name clearly marks it as throw-away — never hcf_pos.
  if (!new RegExp(`^[A-Za-z0-9_]+${suffix}$`).test(name)) {
    throw new Error(`Refusing to recreate "${name}": its name must end with "${suffix}".`);
  }
  return name;
}

/** Drop and recreate the test database, then apply every migration in order. */
export async function recreateTestDatabase(): Promise<void> {
  await recreateDatabase(testDatabaseUrl(), '_test');
}

/** Drop and recreate a throw-away database (name must end with `suffix`), then migrate it. */
export async function recreateDatabase(url: string, suffix: ThrowAwaySuffix): Promise<void> {
  const name = databaseName(url, suffix);

  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }

  await applyMigrations(url);
}

/** Run every migration (raw SQL, in order) on an empty database. */
export async function applyMigrations(url: string): Promise<void> {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    const folders = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const folder of folders) {
      const sql = readFileSync(new URL(`${folder}/migration.sql`, MIGRATIONS_DIR), 'utf8');
      await db.query(sql);
    }
  } finally {
    await db.end();
  }
}

/**
 * A test file that writes a lot of money documents (sales, payments …) gets a database of its own,
 * e.g. hcf_pos_sales_test, so the invoices it leaves behind never change what other files count.
 * Recreated and migrated each time; DATABASE_URL points to it until the file ends.
 */
export async function useOwnTestDatabase(tag: string): Promise<string> {
  if (!/^[a-z]+$/.test(tag)) throw new Error('Use a short lower-case tag.');
  const url = new URL(testDatabaseUrl());
  url.pathname = url.pathname.replace(/_test$/, `_${tag}_test`);
  await recreateDatabase(url.toString(), '_test');
  process.env.DATABASE_URL = url.toString();
  return url.toString();
}

/**
 * Empty a throw-away database's own tables (schema "public") and migrate it again, keeping the
 * database itself (and pg-boss's schema), so a running API reconnects to it. Browser tests only.
 */
export async function resetPublicSchema(url: string, suffix: ThrowAwaySuffix): Promise<void> {
  databaseName(url, suffix); // refuses anything that is not a throw-away database
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await db.query('DROP SCHEMA public CASCADE');
    await db.query('CREATE SCHEMA public');
  } finally {
    await db.end();
  }
  await applyMigrations(url);
}
