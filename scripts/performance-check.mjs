import { spawnSync } from 'node:child_process';

const result = spawnSync('pnpm', ['--filter', '@hcf/api', 'test', '--', 'performance.test.ts'], {
  cwd: process.cwd(),
  env: { ...process.env, HCF_PERFORMANCE: '1' },
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);
