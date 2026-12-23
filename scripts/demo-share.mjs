#!/usr/bin/env node
/**
 * pnpm demo:share — the online demo, run on this computer and shared with a Cloudflare quick tunnel.
 *
 *   pnpm demo:share           start (builds the Docker image the first time), print the public URL
 *   pnpm demo:share --build   rebuild the image first (after "git merge main")
 *   pnpm demo:share --stop    remove a demo container left running
 *
 * Ctrl+C stops the tunnel and the container. Settings: apps/demo.env (git-ignored). The demo uses
 * its own database (Neon), never the development database. No secret is ever printed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
const REQUIRED = [
  'DATABASE_URL',
  'DEMO_OWNER_PASSWORD',
  'DEMO_MANAGER_PASSWORD',
  'DEMO_CASHIER_PASSWORD',
];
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
  const short = REQUIRED.slice(1).filter((key) => values[key].length < 10);
  if (short.length) fail(`These passwords need 10 characters or more: ${short.join(', ')}`);
  if (/-pooler\./.test(values.DATABASE_URL))
    fail(
      'DATABASE_URL is a Neon "pooled" address. In Neon, turn Connection pooling OFF and copy it again.',
    );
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

function containerRunning() {
  const r = run('docker', ['inspect', '-f', '{{.State.Running}}', CONTAINER]);
  return r.stdout.trim() === 'true';
}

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
    console.log('The demo container is stopped.');
    return;
  }
  checkEnvFile();
  checkDocker();
  const cloudflared = await ensureCloudflared();
  buildImageIfNeeded();

  const port = await freePort();
  removeContainer();
  // Only this computer can open the port; visitors come in through the tunnel (HTTPS).
  const started = run('docker', [
    'run',
    '-d',
    '--name',
    CONTAINER,
    '--env-file',
    ENV_FILE,
    '-e',
    `PORT=${port}`,
    '-p',
    `127.0.0.1:${port}:${port}`,
    '-m',
    '512m',
    IMAGE,
  ]);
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

  const tunnel = spawn(
    cloudflared,
    ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  children.push(tunnel);
  let shown = false;
  const watch = (chunk) => {
    const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(String(chunk));
    if (!m || shown) return;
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
    if (!stopping) console.error('The Cloudflare tunnel stopped.');
    stop(1);
  });

  // If the app stops by itself (e.g. out of memory), say so and clean up.
  const timer = setInterval(() => {
    if (!stopping && !containerRunning()) {
      clearInterval(timer);
      const logs = run('docker', ['logs', '--tail', '30', CONTAINER]);
      console.error(`The demo stopped:\n${logs.stdout}${logs.stderr}`);
      stop(1);
    }
  }, 10_000);
}

main().catch((error) => fail(String(error)));
