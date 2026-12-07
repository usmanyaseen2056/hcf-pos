/**
 * The main PC's own key (Phase 10). It locks the two secrets the app keeps in its database — the
 * Google Drive refresh token and the backup key — so neither can be read from a copy of the
 * database alone. The key is a random file in SECRETS_DIR, made on first use, never in git and
 * never in a backup (so a restored database on a new PC asks the Owner to connect Google again and
 * to type the backup password again; the backups themselves only need the password).
 * Phase 11 makes SECRETS_DIR readable only by the app's Windows service.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const KEY_FILE = 'app.key';
const VERSION = 'v1';

export class MachineKey {
  private constructor(private readonly key: Buffer) {}

  /** Read SECRETS_DIR/app.key, or make it the first time. */
  static async load(dir: string): Promise<MachineKey> {
    const file = join(dir, KEY_FILE);
    try {
      const hex = (await readFile(file, 'utf8')).trim();
      if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(`${file} is not a valid key file.`);
      return new MachineKey(Buffer.from(hex, 'hex'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await mkdir(dir, { recursive: true });
    const key = randomBytes(32);
    // "wx": never overwrite a key another process has just written.
    await writeFile(file, key.toString('hex'), { flag: 'wx', mode: 0o600 }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      },
    );
    await chmod(file, 0o600).catch(() => undefined); // Windows: folder rights do this (Phase 11)
    return MachineKey.load(dir);
  }

  /** AES-256-GCM: "v1.<iv>.<tag>.<data>" (base64url). */
  seal(text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return [VERSION, iv, cipher.getAuthTag(), data]
      .map((x) => (typeof x === 'string' ? x : x.toString('base64url')))
      .join('.');
  }

  /** null when it was sealed on another PC (or changed): the Owner sets it up again. */
  open(sealed: string): string | null {
    const [v, iv, tag, data] = sealed.split('.');
    if (v !== VERSION || !iv || !tag || data === undefined) return null;
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(data, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      return null;
    }
  }
}
