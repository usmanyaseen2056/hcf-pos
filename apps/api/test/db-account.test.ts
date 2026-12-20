/**
 * The app's own database account (install.ps1 + scripts/windows/app-role.sql): not a superuser.
 * It owns only the shop database, so migrations, backups (pg_dump) and the app work, but it cannot
 * create roles or databases or open any other database. A restore uses the superuser, whose
 * password is typed at run time (restore-cli asks; never stored).
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeBackup } from '../src/backup/backup-file.js';
import { findPgTools, withDatabase, withUser } from '../src/backup/pg-tools.js';
import { restoreBackup } from '../src/backup/restore.js';
import { loadConfig } from '../src/config.js';
import { applyMigrations, testDatabaseUrl } from './support/test-database.js';

const ROLE_SQL = new URL('../../../scripts/windows/app-role.sql', import.meta.url);
const tag = randomBytes(4).toString('hex');
const role = `hcf_app_${tag}`;
const appDb = `hcf_app_${tag}_test`;
const password = randomBytes(16).toString('hex');
const superUrl = testDatabaseUrl();
const appUrl = withDatabase(withUser(superUrl, role, password), appDb);

/**
 * app-role.sql as psql runs it: :"name" / :'name' variables (install.ps1 passes them with -v), and
 * \gexec (run the query, then run each value it returns as a statement).
 */
function roleSql(pw = password): { sql: string; gexec: boolean }[] {
  const vars: Record<string, string> = { app_role: role, app_db: appDb, app_password: pw };
  const parts = readFileSync(ROLE_SQL, 'utf8')
    .replace(/:"(\w+)"/g, (_, k: string) => `"${vars[k]}"`)
    .replace(/:'(\w+)'/g, (_, k: string) => `'${vars[k]}'`)
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(/(;|\\gexec)/);
  const out: { sql: string; gexec: boolean }[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const sql = parts[i]!.trim();
    if (sql) out.push({ sql, gexec: parts[i + 1] === '\\gexec' });
  }
  return out;
}

async function runRoleSql(db: pg.Client, pw = password): Promise<void> {
  for (const { sql, gexec } of roleSql(pw)) {
    const r = await db.query<Record<string, string>>(sql);
    if (gexec) for (const row of r.rows) for (const v of Object.values(row)) await db.query(v);
  }
}

async function asSuper<T>(database: string, fn: (db: pg.Client) => Promise<T>): Promise<T> {
  const db = new pg.Client({ connectionString: withDatabase(superUrl, database) });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

async function asApp<T>(database: string, fn: (db: pg.Client) => Promise<T>): Promise<T> {
  const db = new pg.Client({ connectionString: withDatabase(appUrl, database) });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

let work = '';

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'hcf-db-account-'));
  await asSuper('postgres', (db) => runRoleSql(db));
}, 60_000);

afterAll(async () => {
  await asSuper('postgres', async (db) => {
    await db.query(`DROP DATABASE IF EXISTS "${appDb}" WITH (FORCE)`);
    await db.query(`DROP ROLE IF EXISTS "${role}"`);
    // Leave the development server as it was.
    await db.query('GRANT CONNECT ON DATABASE postgres TO PUBLIC');
    await db.query('GRANT CONNECT ON DATABASE template1 TO PUBLIC');
  });
  await rm(work, { recursive: true, force: true });
});

describe('the app database account', () => {
  it('is not a superuser and owns only the shop database', async () => {
    const r = await asSuper('postgres', (db) =>
      db.query<{ s: boolean; c: boolean; r: boolean; owner: string }>(
        `SELECT rolsuper AS s, rolcreatedb AS c, rolcreaterole AS r,
                (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = $2) AS owner
           FROM pg_roles WHERE rolname = $1`,
        [role, appDb],
      ),
    );
    expect(r.rows[0]).toEqual({ s: false, c: false, r: false, owner: role });
  });

  it('runs every migration on its own database (no superuser needed)', async () => {
    await applyMigrations(appUrl);
    const n = await asApp(appDb, (db) =>
      db.query<{ n: string }>(`SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'public'`),
    );
    expect(Number(n.rows[0]!.n)).toBeGreaterThan(70);
  }, 120_000);

  it('cannot create roles or databases, or make itself a superuser', async () => {
    await asApp(appDb, async (db) => {
      await expect(db.query('CREATE ROLE intruder LOGIN')).rejects.toThrow(/permission denied/);
      await expect(db.query('CREATE DATABASE intruder')).rejects.toThrow(/permission denied/);
      await expect(db.query(`ALTER ROLE "${role}" SUPERUSER`)).rejects.toThrow(
        /permission denied|must be superuser/,
      );
    });
  });

  it('cannot open the other databases of a shop install (postgres, template1)', async () => {
    for (const other of ['postgres', 'template1'])
      await expect(
        asApp(other, () => Promise.resolve()),
        other,
      ).rejects.toThrow(/permission denied for database/);
  });

  it('backs up its database; a restore (superuser password typed at run time) gives it back', async () => {
    const config = loadConfig();
    const tools = await findPgTools(config);
    await asApp(appDb, (db) =>
      db.query(`UPDATE "BusinessSettings" SET "businessName" = 'Restored shop' WHERE id = 1`),
    );
    await asApp(appDb, (db) =>
      db.query(
        `INSERT INTO "BusinessSettings" (id, "businessName", "addressLine", city, "postalCode", "returnPolicyText", "updatedAt")
         VALUES (1, 'Restored shop', '4504 1st Street SE', 'Calgary', 'T2G 2L3', 'Policy', now())
         ON CONFLICT (id) DO NOTHING`,
      ),
    );
    const dump = join(work, 'database.dump');
    await tools.dump(appUrl, dump); // the nightly backup runs as the app account
    const data = join(work, 'data');
    await mkdir(data, { recursive: true });
    await writeFile(join(data, 'logo.txt'), 'logo');
    const file = join(work, 'HCF-backup-test.hcfbak');
    await writeBackup({
      outFile: file,
      dumpFile: dump,
      dataDir: data,
      manifest: {
        app: 'test',
        createdAt: new Date().toISOString(),
        kind: 'MANUAL',
        database: appDb,
      },
      key: null,
    });

    // The app account alone cannot replace its database …
    await expect(
      restoreBackup({
        file,
        password: null,
        databaseUrl: appUrl,
        dataDir: join(work, 'restored'),
        tools,
        replace: true,
      }),
    ).rejects.toThrow(/permission denied/);
    // … with the superuser (its password typed at run time) it can; the app still owns it.
    await restoreBackup({
      file,
      password: null,
      databaseUrl: appUrl,
      adminUrl: superUrl,
      dataDir: join(work, 'restored'),
      tools,
      replace: true,
    });
    const r = await asApp(appDb, (db) =>
      db.query<{ name: string; owner: string }>(
        `SELECT "businessName" AS name,
                (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()) AS owner
           FROM "BusinessSettings" WHERE id = 1`,
      ),
    );
    expect(r.rows[0]).toEqual({ name: 'Restored shop', owner: role });
  }, 120_000);

  it('a second install run (after a failed one) works: same account and data, new password', async () => {
    const newPassword = randomBytes(16).toString('hex');
    await asSuper('postgres', (db) => runRoleSql(db, newPassword));
    const newUrl = withDatabase(withUser(superUrl, role, newPassword), appDb);
    const db = new pg.Client({ connectionString: newUrl });
    await db.connect();
    try {
      const r = await db.query<{ name: string; s: boolean }>(
        `SELECT "businessName" AS name, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS s
           FROM "BusinessSettings" WHERE id = 1`,
      );
      expect(r.rows[0]).toEqual({ name: 'Restored shop', s: false });
    } finally {
      await db.end();
    }
    await expect(asApp(appDb, () => Promise.resolve())).rejects.toThrow(/password authentication/);
  });
});
