import { access, cp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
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
// The papers the installer needs at the shop, next to the install guide.
await cp(join(root, 'docs', 'RESTORE.md'), join(out, 'RESTORE.md'));
await cp(join(root, 'docs', 'GO-LIVE-CHECKLIST.md'), join(out, 'GO-LIVE-CHECKLIST.md'));

// A package built on Windows must hold Windows' password library, or nobody can sign in at the shop.
const argon2 = join(out, 'apps', 'api', 'node_modules', '@node-rs', 'argon2-win32-x64-msvc');
if (process.platform === 'win32') {
  try {
    await access(argon2);
  } catch {
    console.error(
      '\nSTOP: the package has no Windows password library (@node-rs/argon2-win32-x64-msvc).\n' +
        'Delete the node_modules folder, run "pnpm install" again, then "pnpm deploy:windows".',
    );
    process.exit(1);
  }
}

/** Which code this is: the git commit when there is a .git folder (a GitHub "Download ZIP" has none). */
function commitOf() {
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  const sha = git.status === 0 ? git.stdout.trim() : '';
  return /^[0-9a-f]{40}$/.test(sha)
    ? sha
    : 'unknown (built from a ZIP without git: write down the commit shown on GitHub for the branch)';
}
await stat(join(out, 'apps', 'api'));
await writeFile(
  join(out, 'PACKAGE.txt'),
  [
    'Home Comfort POS Windows package',
    `Commit: ${commitOf()}`,
    `Built: ${new Date().toISOString()} (UTC)`,
    `Built on: ${process.platform}-${process.arch}, Node ${process.version}`,
    '',
  ].join('\r\n'),
);
console.log(`Windows package ready: ${out}`);
if (process.platform !== 'win32')
  console.warn(
    '\nNOTE: built on ' +
      process.platform +
      ", so it holds this system's libraries, not Windows' (the sign-in would fail on the shop PC).\n" +
      'For the shop, build it on a Windows PC: docs/BUILD-ON-WINDOWS.md.',
  );
