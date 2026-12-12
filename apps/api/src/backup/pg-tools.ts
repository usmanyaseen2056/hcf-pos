/**
 * pg_dump / pg_restore (Phase 10). On the main PC they come with PostgreSQL 16 (PG_BIN_DIR or the
 * PATH). On a development Mac without them, the Docker database container runs them instead.
 * The password goes in PGPASSWORD, never on the command line (other programs can see that).
 */
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

export interface DbTarget {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
  sslmode: string | null;
}

/** Prisma's DATABASE_URL → what libpq needs (Prisma's own ?schema= is not a libpq setting). */
export function parseDatabaseUrl(url: string): DbTarget {
  const u = new URL(url);
  return {
    host: u.hostname || 'localhost',
    port: u.port || '5432',
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
    sslmode: u.searchParams.get('sslmode'),
  };
}

export function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${encodeURIComponent(database)}`;
  return u.toString();
}

/** The same server with another account: the superuser for a restore (asked for, never stored). */
export function withUser(url: string, user: string, password: string): string {
  const u = new URL(url);
  u.username = encodeURIComponent(user);
  u.password = encodeURIComponent(password);
  return u.toString();
}

export interface PgTools {
  /** How they are run, for messages ("pg_dump 16.4 (Docker hcf-pos-db)"). */
  describe(): Promise<string>;
  dump(databaseUrl: string, outFile: string): Promise<void>;
  /** Into an EMPTY database. */
  restore(dumpFile: string, databaseUrl: string): Promise<void>;
}

interface Run {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  stdinFile?: string;
  stdoutFile?: string;
}

function run({ command, args, env, stdinFile, stdoutFile }: Run): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...env },
      stdio: [stdinFile ? 'pipe' : 'ignore', stdoutFile ? 'pipe' : 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    let err = '';
    const io: Promise<void>[] = [];
    if (stdinFile) io.push(pipeline(createReadStream(stdinFile), child.stdin!));
    if (stdoutFile) io.push(pipeline(child.stdout!, createWriteStream(stdoutFile)));
    else child.stdout!.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr!.on('data', (d: Buffer) => (err += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      Promise.all(io)
        .then(() => {
          if (code === 0) resolve(out);
          else
            reject(
              new Error(
                `${command} ${args[0] ?? ''} failed: ${err.trim().slice(0, 500) || `exit ${code}`}`,
              ),
            );
        })
        .catch(reject);
    });
  });
}

const DUMP_ARGS = [
  '--format=custom',
  '--no-owner',
  '--no-privileges',
  // pg-boss keeps its job queue in its own schema; it makes it again on start.
  '--exclude-schema=pgboss',
];
const RESTORE_ARGS = ['--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction'];

function connectionArgs(t: DbTarget) {
  return ['--host', t.host, '--port', t.port, '--username', t.user, '--dbname', t.database];
}
const pgEnv = (t: DbTarget): NodeJS.ProcessEnv => ({
  PGPASSWORD: t.password,
  ...(t.sslmode ? { PGSSLMODE: t.sslmode } : {}),
});

/** pg_dump and pg_restore installed on this computer. */
export function nativePgTools(binDir?: string): PgTools {
  const exe = (name: string) =>
    binDir ? join(binDir, process.platform === 'win32' ? `${name}.exe` : name) : name;
  return {
    async describe() {
      return (await run({ command: exe('pg_dump'), args: ['--version'], env: {} })).trim();
    },
    async dump(url, outFile) {
      const t = parseDatabaseUrl(url);
      await run({
        command: exe('pg_dump'),
        args: [...DUMP_ARGS, `--file=${outFile}`, ...connectionArgs(t)],
        env: pgEnv(t),
      });
    },
    async restore(dumpFile, url) {
      const t = parseDatabaseUrl(url);
      await run({
        command: exe('pg_restore'),
        args: [...RESTORE_ARGS, ...connectionArgs(t), dumpFile],
        env: pgEnv(t),
      });
    },
  };
}

/**
 * The tools inside the development Docker container (docker-compose.yml). Inside it PostgreSQL
 * listens on localhost:5432, whatever port the Mac uses.
 */
export function dockerPgTools(container: string): PgTools {
  const inside = (t: DbTarget) => ({ ...t, host: 'localhost', port: '5432' });
  const exec = (t: DbTarget, tool: string, args: string[], extra: Partial<Run>) =>
    run({
      command: 'docker',
      args: [
        'exec',
        '-i',
        '-e',
        'PGPASSWORD',
        container,
        tool,
        ...args,
        ...connectionArgs(inside(t)),
      ],
      env: { PGPASSWORD: t.password },
      ...extra,
    });
  return {
    async describe() {
      const v = await run({
        command: 'docker',
        args: ['exec', container, 'pg_dump', '--version'],
        env: {},
      });
      return `${v.trim()} (Docker ${container})`;
    },
    async dump(url, outFile) {
      await exec(parseDatabaseUrl(url), 'pg_dump', DUMP_ARGS, { stdoutFile: outFile });
    },
    async restore(dumpFile, url) {
      await exec(parseDatabaseUrl(url), 'pg_restore', RESTORE_ARGS, { stdinFile: dumpFile });
    },
  };
}

/** PG_BIN_DIR → pg_dump on the PATH → the Docker container (development only). */
export async function findPgTools(config: {
  PG_BIN_DIR?: string | undefined;
  PG_DOCKER_CONTAINER?: string | undefined;
}): Promise<PgTools> {
  if (config.PG_BIN_DIR) return nativePgTools(config.PG_BIN_DIR);
  const native = nativePgTools();
  try {
    await native.describe();
    return native;
  } catch {
    if (!config.PG_DOCKER_CONTAINER)
      throw new Error(
        'pg_dump was not found. Set PG_BIN_DIR to the PostgreSQL "bin" folder in .env.',
      );
    return dockerPgTools(config.PG_DOCKER_CONTAINER);
  }
}
