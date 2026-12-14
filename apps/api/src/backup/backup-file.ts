/**
 * The backup file (Phase 10, SRS 14): ONE file with the database dump AND the data folder
 * (product photos, logos, receipts), so a restore puts both back.
 *
 *   "HCFBAK1\n"  flags(1: 1 = encrypted)
 *   [encrypted only: salt(16) keyCheck(16) iv(12)]
 *   body = gzip(entries) — encrypted with AES-256-GCM when flags = 1, followed by the 16-byte tag
 *   entries: "F" nameLength(u16) name size(u64) bytes … "E"
 *     manifest.json, database.dump (pg_dump custom format), data/<path> for every data file.
 *
 * The key comes from the Owner's backup password (scrypt with the salt in the file), so a
 * restore needs only the file and the password — on any PC. A wrong password is told apart from
 * a damaged file (keyCheck), and a changed byte anywhere fails the GCM check: nothing is restored.
 * Pure Node (no tar, gpg or age to install on the shop's Windows PC).
 */
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
  type BinaryLike,
  type CipherGCM,
  type ScryptOptions,
} from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readdir, stat } from 'node:fs/promises';
import { dirname, join, posix, relative, sep } from 'node:path';
import { Readable, type Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';

const MAGIC = Buffer.from('HCFBAK1\n', 'latin1');
const SALT = 16;
const CHECK = 16;
const IV = 12;
const TAG = 16;
/** scrypt cost: about 0.1 s on a shop PC; stored in no file (fixed for format 1). */
const SCRYPT: ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const BACKUP_EXTENSION = '.hcfbak';

export interface BackupManifest {
  format: 1;
  app: string;
  createdAt: string;
  /** The shop's time zone (backups since 2026-12-13), so restoring shows shop time. */
  timeZone?: string;
  kind: string;
  database: string;
  dataFiles: number;
  dataBytes: number;
}

export class BackupFileError extends Error {
  constructor(
    readonly code: 'NOT_A_BACKUP' | 'WRONG_PASSWORD' | 'PASSWORD_NEEDED' | 'DAMAGED',
    message: string,
  ) {
    super(message);
  }
}

function scrypt(password: BinaryLike, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password, salt, 32, SCRYPT, (error, key) => (error ? reject(error) : resolve(key))),
  );
}

/** The 32-byte key for a password and salt. */
export const deriveKey = (password: string, salt: Buffer) =>
  scrypt(password.normalize('NFC'), salt);
export const newSalt = () => randomBytes(SALT);
const keyCheck = (key: Buffer) =>
  createHmac('sha256', key).update('hcf-backup-key-check').digest().subarray(0, CHECK);

/** Every file under `dir`, as "a/b.png" (forward slashes on every system). */
export async function listFiles(
  dir: string,
): Promise<{ name: string; path: string; size: number }[]> {
  const out: { name: string; path: string; size: number }[] = [];
  async function walk(d: string) {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const e of entries) {
      const full = join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile())
        out.push({
          name: relative(dir, full).split(sep).join('/'),
          path: full,
          size: (await stat(full)).size,
        });
    }
  }
  await walk(dir);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function entryHeader(name: string, size: number): Buffer {
  const n = Buffer.from(name, 'utf8');
  const h = Buffer.alloc(1 + 2 + n.length + 8);
  h.write('F', 0, 'latin1');
  h.writeUInt16BE(n.length, 1);
  n.copy(h, 3);
  h.writeBigUInt64BE(BigInt(size), 3 + n.length);
  return h;
}

async function* entries(
  manifest: BackupManifest,
  dumpFile: string,
  dataFiles: { name: string; path: string; size: number }[],
): AsyncGenerator<Buffer> {
  const m = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
  yield entryHeader('manifest.json', m.length);
  yield m;
  const files = [
    { name: 'database.dump', path: dumpFile, size: (await stat(dumpFile)).size },
    ...dataFiles.map((f) => ({ ...f, name: `data/${f.name}` })),
  ];
  for (const f of files) {
    yield entryHeader(f.name, f.size);
    let written = 0;
    for await (const chunk of createReadStream(f.path)) {
      written += (chunk as Buffer).length;
      yield chunk as Buffer;
    }
    // A file that changed while it was read would break the format: refuse (the job retries).
    if (written !== f.size) throw new Error(`${f.name} changed while it was backed up.`);
  }
  yield Buffer.from('E', 'latin1');
}

/** Write a backup file. `key` null = not encrypted (no backup password set yet). */
export async function writeBackup(opts: {
  outFile: string;
  dumpFile: string;
  dataDir: string;
  manifest: Omit<BackupManifest, 'dataFiles' | 'dataBytes' | 'format'>;
  key: { key: Buffer; salt: Buffer } | null;
}): Promise<{ manifest: BackupManifest }> {
  const dataFiles = await listFiles(opts.dataDir);
  const manifest: BackupManifest = {
    format: 1,
    ...opts.manifest,
    dataFiles: dataFiles.length,
    dataBytes: dataFiles.reduce((s, f) => s + f.size, 0),
  };
  await mkdir(dirname(opts.outFile), { recursive: true });
  const out = createWriteStream(opts.outFile, { flags: 'wx' });
  const head: Buffer[] = [MAGIC, Buffer.from([opts.key ? 1 : 0])];
  let cipher: CipherGCM | null = null;
  if (opts.key) {
    const iv = randomBytes(IV);
    cipher = createCipheriv('aes-256-gcm', opts.key.key, iv);
    head.push(opts.key.salt, keyCheck(opts.key.key), iv);
  }
  const source = Readable.from(entries(manifest, opts.dumpFile, dataFiles));
  const gzip = createGzip({ level: 6 });
  await new Promise<void>((resolve, reject) =>
    out.write(Buffer.concat(head), (e) => (e ? reject(e) : resolve())),
  );
  if (cipher) {
    await pipeline(source, gzip, cipher as Transform, out, { end: false });
    await new Promise<void>((resolve, reject) =>
      out.end(cipher.getAuthTag(), (e?: Error | null) => (e ? reject(e) : resolve())),
    );
  } else {
    await pipeline(source, gzip, out);
  }
  return { manifest };
}

interface Header {
  encrypted: boolean;
  salt?: Buffer;
  check?: Buffer;
  iv?: Buffer;
  bodyStart: number;
  size: number;
}

async function readHeader(file: string): Promise<Header> {
  const fh = await open(file, 'r');
  try {
    const size = (await fh.stat()).size;
    const buf = Buffer.alloc(MAGIC.length + 1 + SALT + CHECK + IV);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    if (bytesRead < MAGIC.length + 1 || !buf.subarray(0, MAGIC.length).equals(MAGIC))
      throw new BackupFileError('NOT_A_BACKUP', 'This is not a Home Comfort POS backup file.');
    const encrypted = buf[MAGIC.length] === 1;
    if (!encrypted) return { encrypted, bodyStart: MAGIC.length + 1, size };
    let o = MAGIC.length + 1;
    const salt = buf.subarray(o, (o += SALT));
    const check = buf.subarray(o, (o += CHECK));
    const iv = buf.subarray(o, (o += IV));
    if (size < o + TAG) throw new BackupFileError('DAMAGED', 'The backup file is incomplete.');
    return { encrypted, salt, check, iv, bodyStart: o, size };
  } finally {
    await fh.close();
  }
}

/** Reads exact byte counts from a stream of chunks. */
class ByteReader {
  private chunks: Buffer[] = [];
  private length = 0;
  private done = false;
  constructor(private readonly it: AsyncIterator<Buffer>) {}
  private async fill(n: number) {
    while (this.length < n && !this.done) {
      const r = await this.it.next();
      if (r.done) this.done = true;
      else {
        this.chunks.push(r.value);
        this.length += r.value.length;
      }
    }
  }
  async read(n: number): Promise<Buffer> {
    await this.fill(n);
    if (this.length < n) throw new BackupFileError('DAMAGED', 'The backup file is incomplete.');
    const all = Buffer.concat(this.chunks);
    this.chunks = [all.subarray(n)];
    this.length -= n;
    return all.subarray(0, n);
  }
  /** Read to the end; true when nothing was left (the GCM tag and gzip checksum get checked). */
  async atEnd(): Promise<boolean> {
    let extra = this.length;
    for (;;) {
      const r = await this.it.next();
      if (r.done) return extra === 0;
      extra += r.value.length;
    }
  }
  /** Up to `n` bytes, as they come. */
  async *take(n: number): AsyncGenerator<Buffer> {
    let left = n;
    while (left > 0) {
      await this.fill(1);
      if (this.length === 0) throw new BackupFileError('DAMAGED', 'The backup file is incomplete.');
      const all = Buffer.concat(this.chunks);
      const part = all.subarray(0, Math.min(left, all.length));
      this.chunks = [all.subarray(part.length)];
      this.length -= part.length;
      left -= part.length;
      yield part;
    }
  }
}

/** Only these names, and never "..": a file can never land outside the restore folder. */
function safeName(name: string): string {
  const ok =
    name === 'manifest.json' ||
    name === 'database.dump' ||
    (name.startsWith('data/') &&
      !name.includes('\0') &&
      !name.includes('\\') &&
      name
        .slice(5)
        .split('/')
        .every((p) => p !== '' && p !== '.' && p !== '..' && !/^[a-zA-Z]:$/.test(p)));
  if (!ok || posix.normalize(name) !== name)
    throw new BackupFileError('DAMAGED', `The backup file has a file with a wrong name (${name}).`);
  return name;
}

async function bodyStream(file: string, password: string | null) {
  const h = await readHeader(file);
  if (!h.encrypted)
    return { stream: createReadStream(file, { start: h.bodyStart }), decipher: null };
  if (!password)
    throw new BackupFileError('PASSWORD_NEEDED', 'This backup is locked with the backup password.');
  const key = await deriveKey(password, h.salt!);
  if (!timingSafeEqual(keyCheck(key), h.check!))
    throw new BackupFileError('WRONG_PASSWORD', 'The backup password is not right for this file.');
  const fh = await open(file, 'r');
  const tag = Buffer.alloc(TAG);
  try {
    await fh.read(tag, 0, TAG, h.size - TAG);
  } finally {
    await fh.close();
  }
  const decipher = createDecipheriv('aes-256-gcm', key, h.iv!);
  decipher.setAuthTag(tag);
  const stream = createReadStream(file, { start: h.bodyStart, end: h.size - TAG - 1 });
  return { stream, decipher };
}

/**
 * Unpack a backup into `outDir` (manifest.json, database.dump, data/…). Use an EMPTY folder and
 * use what is in it only when this resolves: a damaged or changed file is refused at the end.
 */
export async function readBackup(
  file: string,
  password: string | null,
  outDir: string,
): Promise<BackupManifest> {
  const { stream, decipher } = await bodyStream(file, password);
  const gunzip = createGunzip();
  const plain = decipher ? stream.pipe(decipher).pipe(gunzip) : stream.pipe(gunzip);
  // Errors anywhere in the chain (wrong tag = changed file) end up on the last stream.
  for (const s of [stream, decipher].filter(Boolean))
    s!.on('error', (e: Error) => gunzip.destroy(e));
  let manifest: BackupManifest | null = null;
  try {
    const r = new ByteReader(plain[Symbol.asyncIterator]() as AsyncIterator<Buffer>);
    for (;;) {
      const type = (await r.read(1)).toString('latin1');
      if (type === 'E') break;
      if (type !== 'F') throw new BackupFileError('DAMAGED', 'The backup file is damaged.');
      const nameLength = (await r.read(2)).readUInt16BE(0);
      const name = safeName((await r.read(nameLength)).toString('utf8'));
      const size = Number((await r.read(8)).readBigUInt64BE(0));
      const target = join(outDir, ...name.split('/'));
      if (name === 'manifest.json') {
        manifest = JSON.parse(
          Buffer.concat(await fromAsync(r.take(size))).toString('utf8'),
        ) as BackupManifest;
        continue;
      }
      await mkdir(dirname(target), { recursive: true });
      await pipeline(Readable.from(r.take(size)), createWriteStream(target, { flags: 'wx' }));
    }
    if (!(await r.atEnd()))
      throw new BackupFileError('DAMAGED', 'The backup file has extra bytes.');
  } catch (error) {
    if (error instanceof BackupFileError) throw error;
    throw new BackupFileError(
      'DAMAGED',
      `The backup file is damaged (${(error as Error).message}).`,
    );
  }
  if (!manifest || manifest.format !== 1)
    throw new BackupFileError('DAMAGED', 'The backup file has no description (manifest).');
  return manifest;
}

async function fromAsync(it: AsyncIterable<Buffer>): Promise<Buffer[]> {
  const out: Buffer[] = [];
  for await (const x of it) out.push(x);
  return out;
}

/** Whether a file is a backup, and whether it is locked with a password (no password needed). */
export async function describeBackup(file: string): Promise<{ encrypted: boolean; size: number }> {
  const h = await readHeader(file);
  return { encrypted: h.encrypted, size: h.size };
}
