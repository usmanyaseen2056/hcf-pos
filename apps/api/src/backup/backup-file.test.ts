import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BackupFileError,
  deriveKey,
  describeBackup,
  newSalt,
  readBackup,
  writeBackup,
} from './backup-file.js';
import { MachineKey } from './secrets.js';

let dir: string;
const photo = Buffer.from(Array.from({ length: 70_000 }, (_, i) => (i * 7) % 256));
const logo = Buffer.from('<svg>logo</svg>');

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hcf-backup-file-'));
  await mkdir(join(dir, 'data', 'assets', 'nested'), { recursive: true });
  await writeFile(join(dir, 'data', 'assets', 'photo-1.png'), photo);
  await writeFile(join(dir, 'data', 'assets', 'nested', 'logo.svg'), logo);
  await writeFile(join(dir, 'db.dump'), 'PGDMP fake dump bytes');
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const manifest = {
  app: 'test',
  createdAt: '2026-12-03T04:00:00.000Z',
  kind: 'MANUAL',
  database: 'hcf_pos',
};

async function make(name: string, password: string | null) {
  const salt = newSalt();
  const key = password ? { key: await deriveKey(password, salt), salt } : null;
  const outFile = join(dir, name);
  await writeBackup({
    outFile,
    dumpFile: join(dir, 'db.dump'),
    dataDir: join(dir, 'data'),
    manifest,
    key,
  });
  return outFile;
}

describe('backup file (database + data folder in one file)', () => {
  it('round trip, encrypted: every file comes back byte for byte', async () => {
    const file = await make('a.hcfbak', 'shop-secret-1');
    expect(await describeBackup(file)).toMatchObject({ encrypted: true });
    // Nothing readable inside without the password.
    expect((await readFile(file)).includes(Buffer.from('PGDMP'))).toBe(false);
    const out = join(dir, 'out-a');
    const m = await readBackup(file, 'shop-secret-1', out);
    expect(m).toMatchObject({
      format: 1,
      dataFiles: 2,
      dataBytes: photo.length + logo.length,
      kind: 'MANUAL',
    });
    expect(await readFile(join(out, 'database.dump'), 'utf8')).toBe('PGDMP fake dump bytes');
    expect((await readFile(join(out, 'data', 'assets', 'photo-1.png'))).equals(photo)).toBe(true);
    expect((await readFile(join(out, 'data', 'assets', 'nested', 'logo.svg'))).equals(logo)).toBe(
      true,
    );
  });

  it('a wrong or missing password is told apart from a damaged file', async () => {
    const file = await make('b.hcfbak', 'shop-secret-1');
    await expect(readBackup(file, 'wrong', join(dir, 'out-b1'))).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    await expect(readBackup(file, null, join(dir, 'out-b2'))).rejects.toMatchObject({
      code: 'PASSWORD_NEEDED',
    });
  });

  it('one changed byte anywhere: refused as damaged (nothing is trusted)', async () => {
    const file = await make('c.hcfbak', 'shop-secret-1');
    const bytes = await readFile(file);
    for (const at of [bytes.length - 5, Math.floor(bytes.length / 2), 60]) {
      const copy = Buffer.from(bytes);
      copy[at] = copy[at]! ^ 0x01;
      const bad = join(dir, `c-bad-${at}.hcfbak`);
      await writeFile(bad, copy);
      await expect(
        readBackup(bad, 'shop-secret-1', join(dir, `out-c-${at}`)),
      ).rejects.toBeInstanceOf(BackupFileError);
    }
    await writeFile(join(dir, 'not.hcfbak'), 'hello');
    await expect(
      readBackup(join(dir, 'not.hcfbak'), null, join(dir, 'out-c')),
    ).rejects.toMatchObject({
      code: 'NOT_A_BACKUP',
    });
  });

  it('without a backup password yet: same format, not encrypted', async () => {
    const file = await make('d.hcfbak', null);
    expect(await describeBackup(file)).toMatchObject({ encrypted: false });
    const m = await readBackup(file, null, join(dir, 'out-d'));
    expect(m.dataFiles).toBe(2);
  });

  it('the main PC key: sealed text opens only with the same key', async () => {
    const k = await MachineKey.load(join(dir, 'secrets'));
    const again = await MachineKey.load(join(dir, 'secrets'));
    const sealed = k.seal('refresh-token-123');
    expect(sealed).not.toContain('refresh-token-123');
    expect(again.open(sealed)).toBe('refresh-token-123');
    const other = await MachineKey.load(join(dir, 'other-pc'));
    expect(other.open(sealed)).toBeNull();
    expect(k.open('v1.x.y.z')).toBeNull();
  });
});
