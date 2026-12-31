/**
 * Uploaded files (logos, product photos) live in DATA_DIR/assets, named by their SHA-256, with one
 * Asset row each. DATA_DIR must be included in backups (Phase 10).
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Tx } from '../db/transaction.js';

export interface StoredFileType {
  mimeType: string;
  extension: string;
}

/** Write the file first (same bytes → same name, so a retry is harmless), then the Asset row. */
export async function saveAsset(
  tx: Tx,
  dataDir: string,
  bytes: Buffer,
  type: StoredFileType,
  prefix: string,
) {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const fileName = `${prefix}-${sha256.slice(0, 16)}.${type.extension}`;
  const dir = join(dataDir, 'assets');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, fileName), bytes);
  return tx.asset.create({
    data: {
      fileName,
      mimeType: type.mimeType,
      sizeBytes: bytes.length,
      sha256,
      // Stored with "/" so the path is the same on Windows and macOS; join() handles both.
      storagePath: `assets/${fileName}`,
    },
  });
}

export async function readAsset(dataDir: string, storagePath: string): Promise<Buffer> {
  return readFile(join(dataDir, ...storagePath.split(/[\\/]/)));
}

/**
 * The file, or null when it is not in DATA_DIR any more (e.g. a data folder that was not kept):
 * a logo or photo then shows as "none" instead of an error.
 */
export async function readAssetIfPresent(
  dataDir: string,
  storagePath: string,
): Promise<Buffer | null> {
  try {
    return await readAsset(dataDir, storagePath);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}
