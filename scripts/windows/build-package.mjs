import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '../..');
const out = join(root, 'dist', 'windows', 'HCF-POS');
await rm(join(root, 'dist', 'windows'), { recursive: true, force: true });
await mkdir(out, { recursive: true });

const deploy = spawnSync(
  'pnpm',
  // A flat node_modules of real folders ("hoisted"): pnpm's usual symlinks do not survive being
  // copied to a USB stick and on to C:\HCF-POS (packages then miss their own dependencies).
  [
    '--config.node-linker=hoisted',
    '--filter',
    '@hcf/api',
    'deploy',
    '--ignore-scripts',
    join(out, 'apps', 'api'),
  ],
  { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
);
if (deploy.status !== 0) process.exit(deploy.status ?? 1);

// pnpm deploy copies the whole apps/api folder: never ship this Mac's own data, backups or tests
// to the shop (the main PC makes its own C:\HCF-POS\data and backups).
for (const local of [
  'data',
  'backups',
  'secrets',
  'e2e-data',
  'e2e-backups',
  'test',
  'test-data',
  'test-backups',
  'test-drive',
  '.env',
])
  await rm(join(out, 'apps', 'api', local), { recursive: true, force: true });

await cp(join(root, 'apps', 'web', 'dist'), join(out, 'apps', 'web', 'dist'), { recursive: true });
await cp(join(root, 'scripts', 'windows'), join(out, 'scripts', 'windows'), { recursive: true });
await cp(join(root, '.env.example'), join(out, '.env.example'));
await cp(join(root, 'docs', 'WINDOWS-INSTALL.md'), join(out, 'WINDOWS-INSTALL.md'));

const marker = join(out, 'PACKAGE.txt');
await stat(join(out, 'apps', 'api'));
await import('node:fs/promises').then(({ writeFile }) =>
  writeFile(
    marker,
    'Home Comfort POS Windows package\nBuild time: ' + new Date().toISOString() + '\n',
  ),
);
console.log(`Windows package ready: ${out}`);
if (process.platform !== 'win32')
  console.warn(
    '\nNOTE: built on ' +
      process.platform +
      ", so it holds this system's libraries, not Windows' (the sign-in would fail on the shop PC).\n" +
      'For the shop, download the package from GitHub → Releases (built and tested on Windows).',
  );
