// Runs before "pnpm dev" on the developer machine (Mac or Windows):
// 1. starts Docker Desktop if it is not running and waits for it,
// 2. starts the PostgreSQL container ("pnpm db:up"),
// 3. applies any new database changes ("pnpm db:migrate").
// So "Database not connected" no longer appears just because Docker was closed.
// Development only: production runs PostgreSQL as a Windows service, without Docker.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const WAIT_FOR_DOCKER_MS = 180_000;

function dockerIsRunning() {
  const result = spawnSync('docker', ['info'], { stdio: 'ignore', shell: false });
  return result.status === 0;
}

function dockerIsInstalled() {
  const result = spawnSync('docker', ['--version'], { stdio: 'ignore', shell: false });
  return result.status === 0 || result.error === undefined;
}

function startDockerDesktop() {
  if (process.platform === 'darwin') {
    spawn('open', ['-a', 'Docker'], { stdio: 'ignore', detached: true }).unref();
    return true;
  }
  if (process.platform === 'win32') {
    const exe = path.join(
      process.env.ProgramFiles ?? 'C:\\Program Files',
      'Docker',
      'Docker',
      'Docker Desktop.exe',
    );
    if (!existsSync(exe)) return false;
    spawn(exe, [], { stdio: 'ignore', detached: true }).unref();
    return true;
  }
  return false; // Linux: Docker usually runs as a system service
}

function run(command, args) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    console.error(`\n✖ "${[command, ...args].join(' ')}" did not finish. See the message above.`);
    process.exit(result.status ?? 1);
  }
}

async function main() {
  if (!dockerIsRunning()) {
    if (!dockerIsInstalled()) {
      console.error('✖ Docker Desktop is not installed. Install it, then run "pnpm dev" again.');
      process.exit(1);
    }
    console.log('Docker Desktop is not running — starting it (this can take up to a minute)…');
    if (!startDockerDesktop()) {
      console.error(
        '✖ Could not start Docker Desktop. Open it yourself, then run "pnpm dev" again.',
      );
      process.exit(1);
    }
    const started = Date.now();
    while (!dockerIsRunning()) {
      if (Date.now() - started > WAIT_FOR_DOCKER_MS) {
        console.error(
          '✖ Docker Desktop did not start within 3 minutes. Open it yourself, wait until it says ' +
            '"Engine running", then run "pnpm dev" again.',
        );
        process.exit(1);
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    console.log('✔ Docker Desktop is running.');
  }

  console.log('Starting the database…');
  run('docker', ['compose', 'up', '-d', '--wait']);
  console.log('Applying any new database changes…');
  run('pnpm', ['db:migrate']);
  console.log('✔ Database ready.\n');
}

await main();
