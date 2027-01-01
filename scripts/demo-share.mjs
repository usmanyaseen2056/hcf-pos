#!/usr/bin/env node
/**
 * pnpm demo:share — the online demo, run on this Mac and shared with Tailscale Funnel at a fixed
 * address (https://<this-mac>.<tailnet>.ts.net) that never changes.
 *
 *   pnpm demo:share           start (builds the Docker image the first time), print the address
 *   pnpm demo:share --build   rebuild the image first (after "git merge main")
 *   pnpm demo:share --local   only on this computer: no Funnel, no start after a restart
 *   pnpm demo:share --stop    stop everything: app, demo database (data kept), Funnel, auto-start
 *   pnpm demo:share --empty-shop   back up the demo database, then empty the shop: settings, logo,
 *                                  users, categories, tax, delivery people and terms stay; invoices
 *                                  start at 786 (client 2027-01-01)
 *   pnpm demo:share --sample-data  back up the demo database, then load the sample shop again
 *
 * The client's data is kept on every start, restart and --build: the sample data is only loaded
 * on the very first start (or an empty shop if apps/demo.env says DEMO_START=empty).
 *
 * Order: the demo's own PostgreSQL container (hcf-pos-demo-db, volume hcf-pos-demo-db-data, no port
 * opened on the computer), then the app on 127.0.0.1:10000, then Funnel. Both containers have the
 * Docker restart policy "unless-stopped", Funnel's setting is kept by Tailscale, and a login item
 * (launchd) checks everything after the Mac restarts and keeps it awake while the demo is on.
 *
 * Ctrl+C stops the app (and the start after a restart). Closing the window leaves the demo running.
 * Settings: apps/demo.env; the database password is made once in apps/demo-db.password. Both are
 * git-ignored. No secret is ever printed. It is never the development database.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(SCRIPT), '..');
// DEMO_ENV_FILE: another settings file (tests only).
const ENV_FILE = process.env.DEMO_ENV_FILE ?? path.join(ROOT, 'apps', 'demo.env');
const IMAGE = 'hcf-demo';
const CONTAINER = 'hcf-pos-demo';
const DB_CONTAINER = 'hcf-pos-demo-db';
const DB_VOLUME = 'hcf-pos-demo-db-data';
/** The app's data folder (logos, product photos, receipts): kept when the app is rebuilt. */
const DATA_VOLUME = 'hcf-pos-demo-app-data';
const DB_IMAGE = 'postgres:16';
const NETWORK = 'hcf-pos-demo-net';
const DB_USER = 'hcf_demo';
const DB_NAME = 'hcf_demo';
/** Backups made before switching the shop (git-ignored; owner-only files). */
const BACKUP_DIR = path.join(ROOT, 'apps', 'demo-backups');
const DB_PASSWORD_FILE =
  process.env.DEMO_DB_PASSWORD_FILE ?? path.join(ROOT, 'apps', 'demo-db.password');
const REQUIRED = ['DEMO_OWNER_PASSWORD', 'DEMO_MANAGER_PASSWORD', 'DEMO_CASHIER_PASSWORD'];
/** Fixed, so Funnel always points at the same place. */
const PORT = 10000;

// The login item (Mac). macOS does not let background jobs read ~/Documents, so the job runs a
// copy of this script from Application Support; it needs only Docker and Tailscale, not the repo.
const AGENT_LABEL = 'com.hcf-pos.demo';
const AGENT_HOME = path.join(os.homedir(), 'Library', 'Application Support', 'hcf-pos-demo');
const AGENT_SCRIPT = path.join(AGENT_HOME, 'demo-share.mjs');
const AGENT_PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`);
const AGENT_LOG = path.join(os.homedir(), 'Library', 'Logs', 'hcf-pos-demo.log');
/** Present while the demo should be online (and come back after a restart). */
const ON_FILE = path.join(AGENT_HOME, 'on');

const TAILSCALE_APP_CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
const args = new Set(process.argv.slice(2));

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function run(command, commandArgs, options = {}) {
  return spawnSync(command, commandArgs, { encoding: 'utf8', ...options });
}

function has(command) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  return run(probe, [command]).status === 0;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function removeContainer() {
  run('docker', ['rm', '-f', CONTAINER]);
}

const isOn = () => existsSync(ON_FILE);
function setOn(on) {
  if (on) {
    mkdirSync(AGENT_HOME, { recursive: true, mode: 0o700 });
    writeFileSync(ON_FILE, `${new Date().toISOString()}\n`);
  } else rmSync(ON_FILE, { force: true });
}

/** Read apps/demo.env and check the values are filled in (values never printed). */
function checkEnvFile() {
  if (!existsSync(ENV_FILE)) fail(`${ENV_FILE} is missing. Create it as docs/DEMO-DEPLOY.md says.`);
  const values = {};
  for (const line of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=(.*)$/.exec(line);
    if (m) values[m[1]] = m[2].trim();
  }
  const empty = REQUIRED.filter((key) => !values[key]);
  if (empty.length) fail(`Fill in these values in apps/demo.env: ${empty.join(', ')}`);
  const short = REQUIRED.filter((key) => values[key].length < 10);
  if (short.length) fail(`These passwords need 10 characters or more: ${short.join(', ')}`);
  if (values.DATABASE_URL)
    console.log('Note: DATABASE_URL in apps/demo.env is ignored (the demo uses its own database).');
  if (values.DEMO_MODE !== 'true') fail('apps/demo.env must say DEMO_MODE=true.');
}

const dockerUp = () => run('docker', ['info']).status === 0;

function checkDocker() {
  if (!has('docker')) fail('Docker is not installed. Install Docker Desktop and start it.');
  if (!dockerUp()) fail('Docker Desktop is not running. Start it and try again.');
}

function buildImageIfNeeded() {
  const exists = run('docker', ['image', 'inspect', IMAGE]).status === 0;
  if (exists && !args.has('--build')) return;
  console.log('Building the demo image (about 5–10 minutes the first time)…');
  const r = spawnSync('docker', ['build', '-t', IMAGE, '.'], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) fail('The image did not build. Check the internet connection and try again.');
}

function exists(kind, name) {
  return run('docker', [kind, 'inspect', name]).status === 0;
}

function running(name) {
  return run('docker', ['inspect', '-f', '{{.State.Running}}', name]).stdout.trim() === 'true';
}

/** The database password: made once, kept in apps/demo-db.password (git-ignored, owner only). */
function databasePassword() {
  if (existsSync(DB_PASSWORD_FILE)) return readFileSync(DB_PASSWORD_FILE, 'utf8').trim();
  if (exists('volume', DB_VOLUME))
    fail(
      `apps/demo-db.password is missing but the demo database exists. To start the demo database again from empty: docker rm -f ${CONTAINER} ${DB_CONTAINER} && docker volume rm ${DB_VOLUME} ${DATA_VOLUME}`,
    );
  const password = randomBytes(24).toString('hex');
  writeFileSync(DB_PASSWORD_FILE, `${password}\n`, { mode: 0o600 });
  return password;
}

/** Start the demo's own PostgreSQL (data in its own Docker volume) and wait until it answers. */
async function startDatabase(password, restart) {
  if (!exists('network', NETWORK)) run('docker', ['network', 'create', NETWORK]);
  if (!exists('container', DB_CONTAINER)) {
    console.log('Creating the demo database (first time only)…');
    const r = run(
      'docker',
      [
        'run',
        '-d',
        '--name',
        DB_CONTAINER,
        '--restart',
        restart,
        '--network',
        NETWORK,
        '-v',
        `${DB_VOLUME}:/var/lib/postgresql/data`,
        '-e',
        `POSTGRES_USER=${DB_USER}`,
        '-e',
        `POSTGRES_DB=${DB_NAME}`,
        '-e',
        'POSTGRES_PASSWORD', // the value comes from this process's environment, never the command line
        DB_IMAGE,
      ],
      { env: { ...process.env, POSTGRES_PASSWORD: password } },
    );
    if (r.status !== 0) fail(`The demo database did not start:\n${r.stderr}`);
  } else {
    run('docker', ['update', '--restart', restart, DB_CONTAINER]);
    if (!running(DB_CONTAINER)) {
      const r = run('docker', ['start', DB_CONTAINER]);
      if (r.status !== 0) fail(`The demo database did not start:\n${r.stderr}`);
    }
  }
  // Ready = answers over TCP (during its first set-up it only listens on a local socket).
  for (let i = 0; i < 90; i++) {
    const r = run('docker', [
      'exec',
      DB_CONTAINER,
      'pg_isready',
      '-h',
      '127.0.0.1',
      '-U',
      DB_USER,
      '-d',
      DB_NAME,
    ]);
    if (r.status === 0)
      return `postgresql://${DB_USER}:${password}@${DB_CONTAINER}:5432/${DB_NAME}`;
    await sleep(1000);
  }
  return fail('The demo database did not answer within 90 seconds.');
}

// ---------------------------------------------------------------- Tailscale Funnel

function findTailscale() {
  if (has('tailscale')) return 'tailscale';
  return existsSync(TAILSCALE_APP_CLI) ? TAILSCALE_APP_CLI : null;
}

/** { state, url } — url is this Mac's fixed https address in the tailnet. */
function tailscaleStatus(cli) {
  try {
    const s = JSON.parse(run(cli, ['status', '--json']).stdout);
    const dns = String(s.Self?.DNSName ?? '').replace(/\.$/, '');
    return { state: s.BackendState, url: dns ? `https://${dns}` : null };
  } catch {
    return { state: 'NotRunning', url: null };
  }
}

/** Funnel is on when public https (443) goes to the demo's port. */
function funnelOn(cli) {
  try {
    const s = JSON.parse(run(cli, ['funnel', 'status', '--json']).stdout || '{}');
    const allowed = Object.entries(s.AllowFunnel ?? {}).some(([k, v]) => v && k.endsWith(':443'));
    return allowed && JSON.stringify(s.Web ?? {}).includes(`127.0.0.1:${PORT}`);
  } catch {
    return false;
  }
}

function requireTailscale() {
  const cli = findTailscale();
  if (!cli)
    fail(
      'Tailscale is not installed. Install the Tailscale app (docs/DEMO-DEPLOY.md, step 1), sign in, then run this again.',
    );
  const { state, url } = tailscaleStatus(cli);
  if (state !== 'Running' || !url)
    fail(
      'Tailscale is not connected. Open the Tailscale app (Applications), sign in and switch it on, then run this again.',
    );
  return { cli, url };
}

/**
 * Turn Funnel on in the background (Tailscale keeps it after restarts). The first time, Tailscale
 * prints a link to allow Funnel (and HTTPS) for this Mac and waits until it is allowed.
 */
function startFunnel(cli, interactive) {
  if (funnelOn(cli)) return true;
  if (interactive)
    console.log(
      '\nTurning on Tailscale Funnel. If a link appears, open it, allow Funnel, and come back here…\n',
    );
  run(cli, ['funnel', '--bg', String(PORT)], {
    stdio: interactive ? 'inherit' : 'pipe',
    timeout: (interactive ? 15 : 2) * 60_000,
  });
  return funnelOn(cli);
}

/** The documented "off" form first; "reset" (clears all Funnel/Serve settings) only if needed. */
function stopFunnel(cli) {
  for (const a of [
    ['funnel', '--https=443', 'off'],
    ['funnel', '--bg', '--https=443', 'off'],
    ['funnel', 'reset'],
  ]) {
    if (!funnelOn(cli)) return true;
    run(cli, a);
  }
  return !funnelOn(cli);
}

// ---------------------------------------------------------------- start after a restart (Mac)

const xml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The login item: runs this script with --resume at every sign-in. */
function agentPlist() {
  const searchPath = [
    path.dirname(process.execPath),
    path.join(os.homedir(), '.docker', 'bin'),
    '/Applications/Docker.app/Contents/Resources/bin',
    '/usr/local/bin',
    '/opt/homebrew/bin',
    '/Applications/Tailscale.app/Contents/MacOS',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ].join(':');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(process.execPath)}</string>
    <string>${xml(AGENT_SCRIPT)}</string>
    <string>--resume</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(searchPath)}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${xml(AGENT_LOG)}</string>
  <key>StandardErrorPath</key><string>${xml(AGENT_LOG)}</string>
</dict>
</plist>
`;
}

/** Install the login item and start it now (it keeps the Mac awake while the demo is on). */
function installLoginAgent() {
  if (process.platform !== 'darwin') {
    console.log('Note: starting by itself after a restart is set up on a Mac only.');
    return;
  }
  mkdirSync(AGENT_HOME, { recursive: true, mode: 0o700 });
  copyFileSync(SCRIPT, AGENT_SCRIPT);
  mkdirSync(path.dirname(AGENT_PLIST), { recursive: true });
  mkdirSync(path.dirname(AGENT_LOG), { recursive: true });
  writeFileSync(AGENT_PLIST, agentPlist());
  if (run('plutil', ['-lint', AGENT_PLIST]).status !== 0)
    fail('Could not set up the start after a restart (bad login item file).');
  const domain = `gui/${process.getuid()}`;
  run('launchctl', ['bootout', `${domain}/${AGENT_LABEL}`]);
  const r = run('launchctl', ['bootstrap', domain, AGENT_PLIST]);
  if (r.status !== 0)
    console.log('Note: the start after a restart could not be switched on:', r.stderr.trim());
}

function removeLoginAgent() {
  if (process.platform !== 'darwin') return;
  run('launchctl', ['bootout', `gui/${process.getuid()}/${AGENT_LABEL}`]);
  rmSync(AGENT_PLIST, { force: true });
}

const log = (message) => console.log(`${new Date().toISOString()} ${message}`);

/**
 * pnpm demo:share --resume: run by the login item. If the demo is on: wait for Docker Desktop,
 * make sure the database, the app and Funnel are up, then keep the Mac awake until it is turned off.
 */
async function resume() {
  if (!isOn()) {
    log('The demo is off; nothing to start.');
    return;
  }
  log('Starting the demo after sign-in…');
  for (let waited = 0; !dockerUp(); waited += 10) {
    if (waited >= 20 * 60) {
      log('Docker Desktop did not start within 20 minutes. Start it, then run pnpm demo:share.');
      process.exit(1);
    }
    await sleep(10_000);
  }
  for (const name of [DB_CONTAINER, CONTAINER]) {
    if (!exists('container', name)) log(`${name} is missing: run pnpm demo:share once.`);
    else if (!running(name)) {
      const ok = run('docker', ['start', name]).status === 0;
      log(`Starting ${name}: ${ok ? 'ok' : 'failed'}`);
    }
  }

  const cli = findTailscale();
  if (!cli) log('Tailscale is not installed: the demo runs on this Mac only.');
  else {
    let status = tailscaleStatus(cli);
    for (let i = 0; i < 60 && status.state !== 'Running'; i++) {
      await sleep(10_000);
      status = tailscaleStatus(cli);
    }
    if (status.state !== 'Running') log('Tailscale is not signed in / switched on.');
    else if (startFunnel(cli, false)) log(`Demo is online: ${status.url}`);
    else log('Funnel could not be turned on: run pnpm demo:share.');
  }

  // Keep the Mac awake for as long as this job runs.
  spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).unref();
  for (;;) {
    await sleep(60_000);
    if (!isOn()) {
      log('The demo was turned off.');
      process.exit(0);
    }
    if (dockerUp() && exists('container', CONTAINER) && !running(CONTAINER)) {
      const ok = run('docker', ['start', CONTAINER]).status === 0;
      log(`The app had stopped; starting it: ${ok ? 'ok' : 'failed'}`);
    }
  }
}

// ---------------------------------------------------------------- main

function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

async function waitForHealth(seconds = 30 * 60) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    if (!exists('container', CONTAINER)) return false;
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (res.ok) return true;
    } catch {
      // not listening yet
    }
    await sleep(2000);
  }
  return false;
}

function stopAll() {
  checkDocker();
  setOn(false);
  removeLoginAgent();
  removeContainer();
  run('docker', ['update', '--restart', 'no', DB_CONTAINER]);
  run('docker', ['stop', DB_CONTAINER]);
  const cli = findTailscale();
  if (cli && tailscaleStatus(cli).state === 'Running' && !stopFunnel(cli))
    console.log('Note: Funnel could not be turned off. In a Terminal: tailscale funnel reset');
  console.log('The demo, its database and Funnel are stopped (the demo data is kept).');
  console.log('It will not start again after a restart. Start it again with: pnpm demo:share');
}

/** Back up the demo database to apps/demo-backups (a plain SQL file). Returns its path. */
function backupDatabase() {
  mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = path.join(BACKUP_DIR, `demo-${stamp}.sql`);
  const fd = openSync(file, 'w', 0o600);
  const r = spawnSync(
    'docker',
    ['exec', DB_CONTAINER, 'pg_dump', '-U', DB_USER, '-d', DB_NAME, '--clean', '--if-exists'],
    { stdio: ['ignore', fd, 'pipe'], encoding: 'utf8' },
  );
  closeSync(fd);
  const complete =
    r.status === 0 && readFileSync(file, 'utf8').includes('PostgreSQL database dump complete');
  if (!complete) fail(`The backup did not work, so nothing was changed.\n${r.stderr ?? ''}`);
  return file;
}

/**
 * --empty-shop / --sample-data (client 2027-01-01): back up first, then switch the shop with a
 * one-off copy of the app (the running demo keeps running; everyone is signed out).
 */
async function switchShop(command) {
  checkEnvFile();
  checkDocker();
  if (!exists('container', DB_CONTAINER))
    fail('There is no demo database yet. Start the demo once with: pnpm demo:share');
  if (!running(DB_CONTAINER) && run('docker', ['start', DB_CONTAINER]).status !== 0)
    fail('The demo database did not start.');
  buildImageIfNeeded();
  const databaseUrl = await startDatabaseUrl();
  const file = backupDatabase();
  console.log(`Backup saved: ${path.relative(ROOT, file)}`);
  console.log(
    command === 'empty-shop'
      ? 'Emptying the shop (settings, logo, users, categories, tax, delivery people and terms stay)…'
      : 'Loading the sample shop again (a few minutes)…',
  );
  const r = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--network',
      NETWORK,
      '--env-file',
      ENV_FILE,
      '-e',
      'DATABASE_URL',
      '-v',
      `${DATA_VOLUME}:/app/data`,
      IMAGE,
      'node',
      'apps/api/dist/demo/demo-cli.js',
      command,
    ],
    { stdio: 'inherit', env: { ...process.env, DATABASE_URL: databaseUrl } },
  );
  if (r.status !== 0)
    fail(
      `The switch did not finish. To put the demo back as it was:\n  docker exec -i ${DB_CONTAINER} psql -U ${DB_USER} -d ${DB_NAME} < ${path.relative(ROOT, file)}`,
    );
  console.log(
    command === 'empty-shop'
      ? '\n✔ The demo is now an empty shop. Invoices start at 786. Everyone must sign in again.'
      : '\n✔ The demo has the sample data again. Everyone must sign in again.',
  );
  console.log(
    `To undo: docker exec -i ${DB_CONTAINER} psql -U ${DB_USER} -d ${DB_NAME} < ${path.relative(ROOT, file)}`,
  );
}

/** The demo database's address (its password from apps/demo-db.password, never printed). */
async function startDatabaseUrl() {
  if (!existsSync(DB_PASSWORD_FILE)) fail('apps/demo-db.password is missing.');
  const password = readFileSync(DB_PASSWORD_FILE, 'utf8').trim();
  for (let i = 0; i < 90; i++) {
    const r = run('docker', ['exec', DB_CONTAINER, 'pg_isready', '-h', '127.0.0.1', '-U', DB_USER]);
    if (r.status === 0)
      return `postgresql://${DB_USER}:${password}@${DB_CONTAINER}:5432/${DB_NAME}`;
    await sleep(1000);
  }
  return fail('The demo database did not answer within 90 seconds.');
}

async function main() {
  if (args.has('--print-agent')) return console.log(agentPlist()); // developer check
  if (args.has('--resume')) return resume();
  if (args.has('--stop')) return stopAll();
  if (args.has('--empty-shop')) return switchShop('empty-shop');
  if (args.has('--sample-data')) return switchShop('sample-data');

  const local = args.has('--local');
  checkEnvFile();
  checkDocker();
  const tailscale = local ? null : requireTailscale();
  buildImageIfNeeded();
  const restart = local ? 'no' : 'unless-stopped';
  const databaseUrl = await startDatabase(databasePassword(), restart);

  if (local) setOn(false);
  removeContainer();
  if (!(await portFree(PORT)))
    fail(`Port ${PORT} is used by another program on this Mac. Close it and try again.`);
  // Only this computer can open the port; visitors come in through Funnel (HTTPS).
  const started = run(
    'docker',
    [
      'run',
      '-d',
      '--name',
      CONTAINER,
      '--restart',
      restart,
      '--network',
      NETWORK,
      '--env-file',
      ENV_FILE,
      '-e',
      'DATABASE_URL', // from this process's environment (wins over apps/demo.env)
      '-e',
      `PORT=${PORT}`,
      '-p',
      `127.0.0.1:${PORT}:${PORT}`,
      // Uploaded logos and photos live in DATA_DIR (/app/data): without their own volume they
      // were lost on every --build while the database still pointed at them (logo 500).
      '-v',
      `${DATA_VOLUME}:/app/data`,
      '-m',
      '512m',
      IMAGE,
    ],
    { env: { ...process.env, DATABASE_URL: databaseUrl } },
  );
  if (started.status !== 0) fail(`The demo did not start:\n${started.stderr}`);

  let stopping = false;
  const children = [];
  const quit = (code) => {
    for (const child of children) child.kill();
    process.exit(code);
  };
  // Ctrl+C: stop the app, and do not start it after a restart (the database keeps its data).
  const stop = (code = 0) => {
    if (stopping) return;
    stopping = true;
    console.log('\nStopping the demo…');
    setOn(false);
    removeContainer();
    run('docker', ['update', '--restart', 'no', DB_CONTAINER]);
    if (!local)
      console.log(
        'Stopped. Funnel is still switched on (visitors see an error page). To switch everything off: pnpm demo:share --stop',
      );
    quit(code);
  };
  process.on('SIGINT', () => stop(0));
  // Window closed, or the Mac shuts down: leave the demo as it is (it comes back after a restart).
  process.on('SIGTERM', () => quit(0));
  process.on('SIGHUP', () => quit(0));

  console.log(
    `Starting the demo on http://localhost:${PORT} (the first start loads the sample data)…`,
  );
  // Keep the Mac awake while it starts (afterwards the login item does it).
  if (process.platform === 'darwin' && has('caffeinate'))
    children.push(spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }));

  // Show the demo's own progress lines ("[demo] Loading sample data…") while it starts.
  const progress = spawn('docker', ['logs', '-f', CONTAINER], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(progress);
  const showProgress = (chunk) => {
    for (const line of String(chunk).split(/\r?\n/))
      if (line.includes('[demo]')) console.log(`  ${line.slice(line.indexOf('[demo]') + 7)}`);
  };
  progress.stdout.on('data', showProgress);
  progress.stderr.on('data', showProgress);
  const healthy = await waitForHealth();
  progress.kill();
  if (!healthy) {
    const logs = run('docker', ['logs', '--tail', '30', CONTAINER]);
    console.error(logs.stdout + logs.stderr);
    stop(1);
    return;
  }

  if (local) {
    console.log(`\n  Demo is running on this computer only: http://localhost:${PORT}`);
    console.log('  Ctrl+C stops it.\n');
    watchApp();
    return;
  }

  if (!startFunnel(tailscale.cli, true)) {
    console.error(
      '\nFunnel is not on yet. Open the link Tailscale showed (or the Tailscale admin page), allow Funnel for this Mac, then run pnpm demo:share again.',
    );
    stop(1);
    return;
  }
  setOn(true);
  installLoginAgent();

  console.log('\n  ============================================================');
  console.log(`  Demo is online:  ${tailscale.url}`);
  console.log('  (always the same address)');
  console.log('  Sign in: owner / maria / ayesha (passwords from apps/demo.env)');
  console.log('  Ctrl+C stops the demo. Closing this window leaves it running.');
  console.log('  It starts again by itself after this Mac restarts.');
  console.log('  Switch everything off: pnpm demo:share --stop');
  console.log('  ============================================================\n');
  watchApp();

  // Say so if the app container is removed; Docker itself restarts it after a crash.
  function watchApp() {
    const timer = setInterval(() => {
      if (stopping) return;
      if (!exists('container', CONTAINER)) {
        clearInterval(timer);
        console.error('The demo app is gone (its container was removed).');
        stop(1);
      } else if (!running(CONTAINER)) console.error('The demo app stopped; Docker restarts it…');
    }, 10_000);
  }
}

main().catch((error) => fail(String(error)));
