/**
 * Restore a backup (Phase 10): database AND data folder. Used by the restore command
 * (restore-cli.ts, run by scripts/windows/restore.ps1) and by the automated restore test.
 *
 * Order matters: the whole file is unpacked and checked FIRST (password, nothing changed), and only
 * then is anything replaced. The old data folder is kept next to it ("…before-restore-<time>"),
 * never deleted.
 */
import { shopDateTime } from '@hcf/core';
import { mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import pg from 'pg';
import { readBackup, type BackupManifest } from './backup-file.js';
import { parseDatabaseUrl, withDatabase, type PgTools } from './pg-tools.js';

export class RestoreRefused extends Error {}

const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;

async function isEmptyDir(dir: string) {
  try {
    return (await readdir(dir)).length === 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
}

export async function restoreBackup(opts: {
  file: string;
  password: string | null;
  databaseUrl: string;
  /**
   * An account that may drop and create databases (the PostgreSQL superuser, its password typed at
   * run time). The app's own account cannot (install.ps1). Default: databaseUrl (development).
   */
  adminUrl?: string;
  dataDir: string;
  tools: PgTools;
  /** Replace a database and data folder that already have something in them. */
  replace: boolean;
  now?: Date;
  say?: (line: string) => void;
}): Promise<BackupManifest> {
  const say = opts.say ?? (() => undefined);
  const target = parseDatabaseUrl(opts.databaseUrl);
  const adminUrl = opts.adminUrl ?? opts.databaseUrl;
  const admin = new pg.Client({ connectionString: withDatabase(adminUrl, 'postgres') });
  // The restored database belongs to the app's account, as the installer made it.
  const otherOwner = parseDatabaseUrl(adminUrl).user !== target.user;

  // 1. Unpack and check everything first, next to the data folder (same drive: quick move).
  const parent = dirname(opts.dataDir);
  await stat(parent).catch(() => {
    throw new RestoreRefused(`The folder ${parent} does not exist.`);
  });
  const work = await mkdtemp(join(parent, `.restore-`));
  try {
    say('Checking the backup file and the password…');
    const manifest = await readBackup(opts.file, opts.password, work);
    say(
      `Backup made ${shopDateTime(new Date(manifest.createdAt), manifest.timeZone)} (app ${manifest.app}): database + ${manifest.dataFiles} data files.`,
    );

    // 2. Is the target empty? Refuse to overwrite unless asked to.
    await admin.connect();
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      target.database,
    ]);
    const dataEmpty = await isEmptyDir(opts.dataDir);
    if (!opts.replace && (found.rowCount || !dataEmpty))
      throw new RestoreRefused(
        `The database "${target.database}" or the data folder already exists. ` +
          'Restoring replaces ALL current data: run it again with -Replace (--replace) to do that.',
      );

    // 3. Database: a new empty one, then pg_restore (all or nothing).
    say(`Restoring the database "${target.database}"…`);
    if (found.rowCount)
      await admin.query(`DROP DATABASE ${quoteIdent(target.database)} WITH (FORCE)`);
    await admin.query(
      `CREATE DATABASE ${quoteIdent(target.database)}${otherOwner ? ` OWNER ${quoteIdent(target.user)}` : ''}`,
    );
    if (otherOwner)
      await admin.query(`REVOKE ALL ON DATABASE ${quoteIdent(target.database)} FROM PUBLIC`);
    await opts.tools.restore(join(work, 'database.dump'), opts.databaseUrl);

    // 4. Data folder: keep the old one, put the backup's in its place.
    say('Restoring the data folder (photos, logos)…');
    if (!dataEmpty) {
      const stamp = shopDateTime(opts.now ?? new Date(), manifest.timeZone).replace(/[ :]/g, '-');
      const keep = join(parent, `${basename(opts.dataDir)}.before-restore-${stamp}`);
      await rename(opts.dataDir, keep);
      say(`The old data folder is kept as ${keep}.`);
    } else {
      await rm(opts.dataDir, { recursive: true, force: true });
    }
    const restored = join(work, 'data');
    const hasData = await stat(restored).then(
      () => true,
      () => false,
    );
    if (hasData) await rename(restored, opts.dataDir);
    else await mkdir(opts.dataDir, { recursive: true });
    say('Done.');
    return manifest;
  } finally {
    await admin.end().catch(() => undefined);
    await rm(work, { recursive: true, force: true });
  }
}
