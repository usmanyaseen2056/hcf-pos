/**
 * Restore a backup from the command line (Phase 10). On the shop's Windows PC this is run by
 * scripts/windows/restore.ps1 (see docs/RESTORE.md); on a Mac: pnpm --filter @hcf/api restore.
 *
 *   restore-cli <backup file> [--replace]
 *
 * Restores into DATABASE_URL and DATA_DIR from .env. Asks for the backup password (or reads it
 * from HCF_BACKUP_PASSWORD, which restore.ps1 sets without showing it).
 */
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { loadConfig } from '../config.js';
import { BackupFileError, describeBackup } from './backup-file.js';
import pg from 'pg';
import { findPgTools, withDatabase, withUser } from './pg-tools.js';
import { restoreBackup, RestoreRefused } from './restore.js';

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput;
    let asked = false;
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
      if (!asked) {
        asked = true;
        write.call(rl, s);
      } else if (s.includes('\n')) write.call(rl, '\n');
    };
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

/** Superuser or CREATEDB? (False too when the account cannot even reach the server's list.) */
async function canCreateDatabases(databaseUrl: string): Promise<boolean> {
  const db = new pg.Client({ connectionString: withDatabase(databaseUrl, 'postgres') });
  try {
    await db.connect();
    const r = await db.query<{ ok: boolean }>(
      'SELECT rolsuper OR rolcreatedb AS ok FROM pg_roles WHERE rolname = current_user',
    );
    return r.rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await db.end().catch(() => undefined);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const replace = args.includes('--replace');
  if (!file) {
    console.log('Usage: restore-cli <backup file (.hcfbak)> [--replace]');
    process.exit(2);
  }
  const config = loadConfig();
  const info = await describeBackup(file);
  let password: string | null = null;
  if (info.encrypted)
    password = process.env.HCF_BACKUP_PASSWORD || (await askHidden('Backup password: '));
  // The app's own database account cannot drop or create databases (install.ps1): then the
  // PostgreSQL superuser password is needed — asked now (or HCF_PG_ADMIN_PASSWORD from
  // restore.ps1), used for this restore only, never stored.
  let adminUrl: string | undefined;
  if (!(await canCreateDatabases(config.DATABASE_URL))) {
    const adminPassword =
      process.env.HCF_PG_ADMIN_PASSWORD ||
      (await askHidden('PostgreSQL superuser (postgres) password: '));
    adminUrl = withUser(
      config.DATABASE_URL,
      process.env.HCF_PG_ADMIN_USER || 'postgres',
      adminPassword,
    );
  }
  const tools = await findPgTools(config);
  console.log(`Using ${await tools.describe()}`);
  await restoreBackup({
    file,
    password,
    databaseUrl: config.DATABASE_URL,
    ...(adminUrl ? { adminUrl } : {}),
    dataDir: config.DATA_DIR,
    tools,
    replace,
    say: (line) => console.log(line),
  });
  console.log('The backup is restored. Start the app and sign in to check it.');
}

main().catch((error: unknown) => {
  if (error instanceof BackupFileError || error instanceof RestoreRefused)
    console.error(error.message);
  else console.error(`The restore failed: ${(error as Error).message}`);
  process.exit(1);
});
