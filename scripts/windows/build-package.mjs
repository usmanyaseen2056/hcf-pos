import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '../..');
const out = join(root, 'dist', 'windows', 'HCF-POS');
await rm(join(root, 'dist', 'windows'), { recursive: true, force: true });
await mkdir(out, { recursive: true });

const deploy = spawnSync(
  'pnpm',
  ['--filter', '@hcf/api', 'deploy', '--ignore-scripts', join(out, 'apps', 'api')],
  { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
);
if (deploy.status !== 0) process.exit(deploy.status ?? 1);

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
