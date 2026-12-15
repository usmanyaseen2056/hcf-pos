/**
 * The browser tests' own shop (started by Playwright — "pnpm test:e2e"). It never touches the
 * development database (hcf_pos) or the Docker containers:
 *
 *   1. hcf_pos_e2e is dropped, recreated, migrated and loaded with the sample data.
 *   2. A "database switch" sits between this API and PostgreSQL. Tests turn it off and on to
 *      simulate "the database is down" — new connections are refused and open ones are cut,
 *      exactly what a stopped PostgreSQL does — while the real database keeps running.
 *   3. The API runs on port 3100 and the screens on 5174 (the owner's "pnpm dev" uses 3000 / 5173).
 *
 * Switch control (only on this computer): POST http://127.0.0.1:3199/database/down | /database/up
 * POST http://127.0.0.1:3199/database/reset-sample empties hcf_pos_e2e and loads exactly what
 * "pnpm db:seed" loads (demo + sample sales + sample purchasing), for tests that follow a checklist.
 * POST http://127.0.0.1:3199/database/reset-fresh leaves what the Windows installer leaves: base data
 * only, no users, first invoice number 185 (the first-run setup).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createPrismaClient } from '../../src/prisma/create-prisma-client.js';
import { seedBase } from '../../src/seed/base.js';
import { seedDemo } from '../../src/seed/demo.js';
import { DEMO_COUNTER_STARTS } from '../../src/seed/demo-data.js';
import { seedSample } from '../../src/seed/sample.js';
import { recreateDatabase, resetPublicSchema, throwAwayDatabaseUrl } from './test-database.js';

export const E2E_PORTS = { api: 3100, web: 5174, databaseSwitch: 5499, control: 3199 } as const;

const API_DIR = fileURLToPath(new URL('../..', import.meta.url));
const WEB_DIR = path.join(API_DIR, '..', 'web');
const DATA_DIR = path.join(API_DIR, 'e2e-data');
/** Phase 10: the browser tests' own backup folder, PC key, and "Google Drive" (a folder). */
const BACKUP_DIR = path.join(API_DIR, 'e2e-backups', 'backups');
const SECRETS_DIR = path.join(API_DIR, 'e2e-backups', 'secrets');
export const E2E_DRIVE_DIR = path.join(API_DIR, 'e2e-backups', 'google-drive');
const freshFolders = () => {
  for (const dir of [BACKUP_DIR, E2E_DRIVE_DIR]) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }
};

/** A TCP pass-through to PostgreSQL that can be switched off (refuse + cut) and on again. */
function databaseSwitch(target: { host: string; port: number }) {
  const open = new Set<net.Socket>();
  let server: net.Server | null = null;

  const start = () =>
    new Promise<void>((resolve, reject) => {
      server = net.createServer((client) => {
        const db = net.connect(target);
        open.add(client).add(db);
        const close = () => {
          client.destroy();
          db.destroy();
          open.delete(client);
          open.delete(db);
        };
        client.on('error', close).on('close', close);
        db.on('error', close).on('close', close);
        client.pipe(db).pipe(client);
      });
      server.once('error', reject);
      server.listen(E2E_PORTS.databaseSwitch, '127.0.0.1', () => resolve());
    });

  const stop = () =>
    new Promise<void>((resolve) => {
      for (const socket of open) socket.destroy();
      open.clear();
      if (!server) return resolve();
      const s = server;
      server = null;
      s.close(() => resolve());
    });

  return { start, stop, isOn: () => server !== null };
}

function run(command: string, args: string[], options: { cwd: string; env?: NodeJS.ProcessEnv }) {
  return spawn(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

function waitFor(child: ChildProcess) {
  return new Promise<void>((resolve, reject) =>
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`)))),
  );
}

async function main() {
  // 1. Own database, recreated every run.
  const url = throwAwayDatabaseUrl('_e2e', process.env.E2E_DATABASE_URL);
  await recreateDatabase(url, '_e2e');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  freshFolders();
  const prisma = createPrismaClient(url);
  try {
    await seedBase(prisma, { counterStarts: { ...DEMO_COUNTER_STARTS } });
    await seedDemo(prisma, process.env, { dataDir: DATA_DIR });
  } finally {
    await prisma.$disconnect();
  }

  /** Cut the API off, empty and re-seed the database, switch back on. */
  const resetTo = async (kind: 'sample' | 'fresh') => {
    await dbSwitch.stop();
    try {
      freshFolders();
      await resetPublicSchema(url, '_e2e');
      const db = createPrismaClient(url);
      try {
        if (kind === 'sample') await seedSample(db, process.env, { dataDir: DATA_DIR });
        else await seedBase(db, { counterStarts: { INVOICE: 185 } });
      } finally {
        await db.$disconnect();
      }
    } finally {
      await dbSwitch.start();
    }
  };

  // 2. The database switch, and its control address for the tests.
  const real = new URL(url);
  const dbSwitch = databaseSwitch({ host: real.hostname, port: Number(real.port || 5432) });
  await dbSwitch.start();
  http
    .createServer((req, res) => {
      const answer = (status: number) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ database: dbSwitch.isOn() ? 'up' : 'down' }));
      };
      const reset = /^\/database\/reset-(sample|fresh)$/.exec(req.url ?? '')?.[1];
      if (req.method === 'POST' && reset)
        void resetTo(reset as 'sample' | 'fresh').then(
          () => answer(200),
          (error: unknown) => {
            console.error(error);
            answer(500);
          },
        );
      else if (req.method === 'POST' && req.url === '/database/down')
        void dbSwitch.stop().then(() => answer(200));
      else if (req.method === 'POST' && req.url === '/database/up') {
        if (dbSwitch.isOn()) answer(200);
        else void dbSwitch.start().then(() => answer(200));
      } else answer(req.url === '/status' ? 200 : 404);
    })
    .listen(E2E_PORTS.control, '127.0.0.1');

  // 3. API (built fresh) and screens on their own ports.
  await waitFor(
    run(
      process.execPath,
      [
        path.join(API_DIR, '..', '..', 'node_modules', 'typescript', 'bin', 'tsc'),
        '-p',
        'tsconfig.build.json',
      ],
      {
        cwd: API_DIR,
      },
    ),
  );
  const viaSwitch = new URL(url);
  viaSwitch.hostname = '127.0.0.1';
  viaSwitch.port = String(E2E_PORTS.databaseSwitch);
  const children = [
    run(process.execPath, ['dist/main.js'], {
      cwd: API_DIR,
      env: {
        NODE_ENV: 'development',
        API_PORT: String(E2E_PORTS.api),
        DATABASE_URL: viaSwitch.toString(),
        DATA_DIR,
        BACKUP_DIR,
        SECRETS_DIR,
        DRIVE_MODE: 'folder',
        DRIVE_FOLDER: E2E_DRIVE_DIR,
        LOG_LEVEL: 'warn',
        // The browser tests sign in many times a minute; production always keeps the limit.
        SIGN_IN_LIMIT: 'off',
        // No internet for address suggestions (a port nothing answers on): the tests never depend
        // on an outside service, and typing an address by hand must still work.
        ADDRESS_SUGGEST_URL: 'http://127.0.0.1:9',
      },
    }),
    run(process.execPath, [path.join(WEB_DIR, 'node_modules', 'vite', 'bin', 'vite.js')], {
      cwd: WEB_DIR,
      env: { HCF_WEB_PORT: String(E2E_PORTS.web), HCF_API_PORT: String(E2E_PORTS.api) },
    }),
  ];
  const stopAll = () => {
    for (const child of children) child.kill();
    process.exit(0);
  };
  process.on('SIGINT', stopAll).on('SIGTERM', stopAll);
  for (const child of children) child.on('exit', stopAll);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
