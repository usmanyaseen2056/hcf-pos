#!/usr/bin/env node
/**
 * pnpm demo:share — the online demo, run on this computer and shared with a Cloudflare quick tunnel.
 *
 *   pnpm demo:share           start (builds the Docker image the first time), print the public URL
 *   pnpm demo:share --build   rebuild the image first (after "git merge main")
 *   pnpm demo:share --local   the same without the tunnel: only on this computer (to try it)
 *   pnpm demo:share --stop    stop everything, the demo database too (its data is kept)
 *
 * Order: the demo's own PostgreSQL container (hcf-pos-demo-db, volume hcf-pos-demo-db-data, no port
 * opened on the computer), then the app, then the tunnel. Ctrl+C stops the tunnel and the app; the
 * database keeps running with its data. It is never the development database.
 * Settings: apps/demo.env; the database password is made once in apps/demo-db.password. Both are
 * git-ignored. No secret is ever printed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// DEMO_ENV_FILE: another settings file (tests only).
const ENV_FILE = process.env.DEMO_ENV_FILE ?? path.join(ROOT, 'apps', 'demo.env');
const IMAGE = 'hcf-demo';
const CONTAINER = 'hcf-pos-demo';
const DB_CONTAINER = 'hcf-pos-demo-db';
const DB_VOLUME = 'hcf-pos-demo-db-data';
const DB_IMAGE = 'postgres:16';
const NETWORK = 'hcf-pos-demo-net';
const DB_USER = 'hcf_demo';
const DB_NAME = 'hcf_demo';
const DB_PASSWORD_FILE =
  process.env.DEMO_DB_PASSWORD_FILE ?? path.join(ROOT, 'apps', 'demo-db.password');
const REQUIRED = ['DEMO_OWNER_PASSWORD', 'DEMO_MANAGER_PASSWORD', 'DEMO_CASHIER_PASSWORD'];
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

function removeContainer() {
  run('docker', ['rm', '-f', CONTAINER]);
}

/** Read apps/demo.env and check the four values are filled in (values never printed). */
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

function checkDocker() {
  if (!has('docker')) fail('Docker is not installed. Install Docker Desktop and start it.');
  if (run('docker', ['info']).status !== 0)
    fail('Docker Desktop is not running. Start it and try again.');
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
      `apps/demo-db.password is missing but the demo database exists. To start the demo database again from empty: docker rm -f ${DB_CONTAINER} && docker volume rm ${DB_VOLUME}`,
    );
  const password = randomBytes(24).toString('hex');
  writeFileSync(DB_PASSWORD_FILE, `${password}\n`, { mode: 0o600 });
  return password;
}

/** Start the demo's own PostgreSQL (data in its own Docker volume) and wait until it answers. */
async function startDatabase(password) {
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
  } else if (!running(DB_CONTAINER)) {
    const r = run('docker', ['start', DB_CONTAINER]);
    if (r.status !== 0) fail(`The demo database did not start:\n${r.stderr}`);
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
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return fail('The demo database did not answer within 90 seconds.');
}

/** Where we keep our own copy of cloudflared when it is not installed (no admin rights needed). */
const OWN_CLOUDFLARED =
  process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'hcf-demo', 'cloudflared.exe')
    : path.join(os.homedir(), '.local', 'bin', 'cloudflared');

function findCloudflared() {
  if (has('cloudflared')) return 'cloudflared';
  return existsSync(OWN_CLOUDFLARED) ? OWN_CLOUDFLARED : null;
}

/**
 * Download Cloudflare's own release from GitHub. The file must match the checksum GitHub keeps for
 * it; on a Mac it must also carry Cloudflare's Apple signature.
 */
async function downloadCloudflared() {
  const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
  const name = {
    darwin: `cloudflared-darwin-${arch}.tgz`,
    win32: `cloudflared-windows-${arch}.exe`,
    linux: `cloudflared-linux-${arch}`,
  }[process.platform];
  if (!name) return false;
  console.log(`Downloading ${name} from Cloudflare's GitHub releases…`);
  const release = await (
    await fetch('https://api.github.com/repos/cloudflare/cloudflared/releases/latest')
  ).json();
  const asset = release.assets?.find((a) => a.name === name);
  if (!asset?.digest?.startsWith('sha256:')) return false;
  const bytes = Buffer.from(await (await fetch(asset.browser_download_url)).arrayBuffer());
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (`sha256:${sha}` !== asset.digest) fail('The cloudflared download is damaged (checksum).');

  const dir = mkdtempSync(path.join(os.tmpdir(), 'hcf-cloudflared-'));
  try {
    let binary = path.join(dir, name);
    writeFileSync(binary, bytes);
    if (name.endsWith('.tgz')) {
      if (run('tar', ['-xzf', binary, '-C', dir]).status !== 0) return false;
      binary = path.join(dir, 'cloudflared');
    }
    if (process.platform === 'darwin') {
      const sig = run('codesign', ['-dv', '--verbose=2', binary]);
      const signed = run('codesign', ['--verify', '--strict', binary]).status === 0;
      if (!signed || !/Developer ID Application: Cloudflare Inc\./.test(sig.stderr))
        fail('The cloudflared download is not signed by Cloudflare.');
    }
    mkdirSync(path.dirname(OWN_CLOUDFLARED), { recursive: true });
    copyFileSync(binary, OWN_CLOUDFLARED);
    chmodSync(OWN_CLOUDFLARED, 0o755);
    return true;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function ensureCloudflared() {
  const found = findCloudflared();
  if (found) return found;
  if (process.platform === 'darwin' && has('brew')) {
    console.log('Installing cloudflared with Homebrew…');
    spawnSync('brew', ['install', 'cloudflared'], { stdio: 'inherit' });
    const installed = findCloudflared();
    if (installed) return installed;
    console.log('Homebrew could not install it.');
  }
  if ((await downloadCloudflared()) && existsSync(OWN_CLOUDFLARED)) return OWN_CLOUDFLARED;
  return fail(
    'cloudflared is missing. Mac: "brew install cloudflared". Windows: "winget install --id Cloudflare.cloudflared".',
  );
}

/** The first free port from 10000 up. */
function freePort(port = 10000) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(freePort(port + 1)));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(port)));
  });
}

const containerRunning = () => running(CONTAINER);

async function waitForHealth(port, seconds = 30 * 60) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    if (!containerRunning()) return false;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return true;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

async function main() {
  if (args.has('--stop')) {
    checkDocker();
    removeContainer();
    run('docker', ['stop', DB_CONTAINER]);
    console.log('The demo and its database are stopped (the demo data is kept).');
    return;
  }
  const local = args.has('--local');
  checkEnvFile();
  checkDocker();
  const cloudflared = local ? null : await ensureCloudflared();
  buildImageIfNeeded();
  const databaseUrl = await startDatabase(databasePassword());

  const port = await freePort();
  removeContainer();
  // Only this computer can open the port; visitors come in through the tunnel (HTTPS).
  const started = run(
    'docker',
    [
      'run',
      '-d',
      '--name',
      CONTAINER,
      '--network',
      NETWORK,
      '--env-file',
      ENV_FILE,
      '-e',
      'DATABASE_URL', // from this process's environment (wins over apps/demo.env)
      '-e',
      `PORT=${port}`,
      '-p',
      `127.0.0.1:${port}:${port}`,
      '-m',
      '512m',
      IMAGE,
    ],
    { env: { ...process.env, DATABASE_URL: databaseUrl } },
  );
  if (started.status !== 0) fail(`The demo did not start:\n${started.stderr}`);

  let stopping = false;
  const children = [];
  const stop = (code = 0) => {
    if (stopping) return;
    stopping = true;
    console.log('\nStopping the demo…');
    for (const child of children) child.kill();
    removeContainer();
    process.exit(code);
  };
  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));

  console.log(
    `Starting the demo on http://localhost:${port} (the first start loads the sample data)…`,
  );
  // Keep the Mac awake while the demo runs (Windows: set it in the power settings yourself).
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
  const healthy = await waitForHealth(port);
  progress.kill();
  if (!healthy) {
    const logs = run('docker', ['logs', '--tail', '30', CONTAINER]);
    console.error(logs.stdout + logs.stderr);
    stop(1);
    return;
  }

  if (local) {
    console.log(`\n  Demo is running on this computer only: http://localhost:${port}`);
    console.log('  Ctrl+C stops it.\n');
    watchApp();
    return;
  }

  watchApp();
  startTunnel(1);

  // Cloudflare sometimes refuses a new quick tunnel for a few minutes (too many requests, or
  // its service is busy). Then cloudflared quits before it prints a demo address: try again a
  // few times, and if it still fails show Cloudflare's own error lines.
  function startTunnel(attempt) {
    const MAX_ATTEMPTS = 3;
    const tunnel = spawn(
      cloudflared,
      ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    children.push(tunnel);
    let shown = false;
    const recent = [];
    const watch = (chunk) => {
      const text = String(chunk);
      recent.push(...text.split('\n').filter((l) => l.trim()));
      recent.splice(0, Math.max(0, recent.length - 40));
      if (shown) return;
      // The demo address, never Cloudflare's own api.trycloudflare.com (it appears in errors).
      const m = [...text.matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/g)].find(
        (x) => x[1] !== 'api',
      );
      if (!m) return;
      shown = true;
      console.log('\n  ============================================================');
      console.log(`  Demo is online:  ${m[0]}`);
      console.log('  Sign in: owner / maria / ayesha (passwords from apps/demo.env)');
      console.log('  Keep this window open. Ctrl+C stops the demo.');
      console.log('  ============================================================\n');
    };
    tunnel.stdout.on('data', watch);
    tunnel.stderr.on('data', watch);
    tunnel.on('exit', () => {
      if (stopping) return;
      if (!shown && attempt < MAX_ATTEMPTS) {
        console.error(
          `Cloudflare did not give a demo address (try ${attempt} of ${MAX_ATTEMPTS}). Trying again in 20 seconds…`,
        );
        setTimeout(() => {
          if (!stopping) startTunnel(attempt + 1);
        }, 20_000);
        return;
      }
      const errors = recent.filter((l) => /\bERR\b|error|failed|429|too many/i.test(l));
      console.error(
        shown ? 'The Cloudflare tunnel stopped.' : 'Cloudflare would not open a demo address.',
      );
      if (errors.length) console.error(`Cloudflare said:\n  ${errors.slice(-6).join('\n  ')}`);
      if (!shown) {
        console.error(
          'This is on Cloudflare’s side, not the shop app. Wait about 10 minutes and run pnpm demo:share again.\n' +
            'Check that this Mac is online. To use the demo on this Mac only: pnpm demo:share --local',
        );
      }
      stop(1);
    });
  }

  // If the app stops by itself (e.g. out of memory), say so and clean up.
  function watchApp() {
    const timer = setInterval(() => {
      if (!stopping && !containerRunning()) {
        clearInterval(timer);
        const logs = run('docker', ['logs', '--tail', '30', CONTAINER]);
        console.error(`The demo stopped:\n${logs.stdout}${logs.stderr}`);
        stop(1);
      }
    }, 10_000);
  }
}

main().catch((error) => fail(String(error)));
