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

/** postgresql://…/hcf_pos → postgresql://…/hcf_pos_test */
export function testDatabaseUrl(): string {
  loadRootEnv();
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL is missing. Copy .env.example to .env.');
  const url = new URL(base);
  const name = url.pathname.slice(1);
  if (!name.endsWith('_test')) url.pathname = `/${name}_test`;
  return url.toString();
}

function databaseName(url: string): string {
  const name = new URL(url).pathname.slice(1);
  // Safety: only ever drop a database whose name clearly marks it as a test database.
  if (!/^[A-Za-z0-9_]+_test$/.test(name)) {
    throw new Error(`Refusing to recreate "${name}": test database names must end with "_test".`);
  }
  return name;
}

/** Drop and recreate the test database, then apply every migration in order. */
export async function recreateTestDatabase(): Promise<void> {
  const url = testDatabaseUrl();
  const name = databaseName(url);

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
