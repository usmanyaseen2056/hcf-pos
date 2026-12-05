/**
 * Photos and other uploads (products, logos, receipts).
 *
 * A phone photo is often 8–12 MB, more than the server takes (5 MB). Before it is sent, the photo
 * is made smaller here, in the browser: its longest side at most 1600 px, saved as JPEG at 85 %
 * quality (usually 300–700 KB). A PNG already under 5 MB is sent as it is, so a transparent
 * background stays transparent.
 */
import { ApiError, errorMessage } from './api/client';

export const MAX_PHOTO_MB = 5;
const MAX_PHOTO_BYTES = MAX_PHOTO_MB * 1024 * 1024;
export const PHOTO_LONGEST_SIDE = 1600;
export const PHOTO_JPEG_QUALITY = 0.85;

/** The message for a file that is not a photo the shop can use (null = fine). */
export function photoTypeProblem(file: File): string | null {
  const type = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  if (type === 'image/jpeg' || type === 'image/png') return null;
  if (!type && /\.(jpe?g|png)$/.test(name)) return null;
  if (type === 'image/heic' || type === 'image/heif' || /\.hei[cf]$/.test(name))
    return 'This photo is in iPhone format (HEIC). Please choose a JPG or PNG photo.';
  return 'Please choose a photo as JPG or PNG.';
}

const isPng = (file: File) =>
  file.type.toLowerCase() === 'image/png' || (!file.type && /\.png$/i.test(file.name));

/** What drawing needs: the browser's canvas, or a stand-in in tests. */
export interface PhotoCanvas {
  load(file: Blob): Promise<{ width: number; height: number; image: unknown; close(): void }>;
  canvas(
    width: number,
    height: number,
  ): {
    getContext(kind: '2d'): {
      fillStyle: unknown;
      fillRect(x: number, y: number, w: number, h: number): void;
      drawImage(image: never, x: number, y: number, w: number, h: number): void;
    } | null;
    toBlob(done: (blob: Blob | null) => void, type: string, quality?: number): void;
  };
}

const browserCanvas: PhotoCanvas = {
  async load(file) {
    // Applies the phone's "this side up" (EXIF orientation), so photos are not sideways.
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      image: bitmap,
      close: () => bitmap.close(),
    };
  },
  canvas(width, height) {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  },
};

/** The size to draw at: the longest side at most 1600 px, never made bigger. */
export function shrunkSize(width: number, height: number, longest = PHOTO_LONGEST_SIDE) {
  const scale = Math.min(1, longest / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const baseName = (name: string) => name.replace(/\.[^.]*$/, '') || 'photo';

/**
 * The photo to upload. Throws an Error with a message for people when the file cannot be read.
 */
export async function shrinkPhoto(file: File, draw: PhotoCanvas = browserCanvas): Promise<File> {
  if (isPng(file) && file.size <= MAX_PHOTO_BYTES) return file;
  let loaded: Awaited<ReturnType<PhotoCanvas['load']>>;
  try {
    loaded = await draw.load(file);
  } catch {
    throw new Error('This photo could not be opened. Please choose another JPG or PNG photo.');
  }
  try {
    const size = shrunkSize(loaded.width, loaded.height);
    const canvas = draw.canvas(size.width, size.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot make the photo smaller.');
    const encode = (type: string, quality?: number) =>
      new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('The photo could not be made smaller.'))),
          type,
          quality,
        ),
      );
    if (isPng(file)) {
      // A big PNG: smaller, still PNG (keeps transparency) if that is enough.
      ctx.drawImage(loaded.image as never, 0, 0, size.width, size.height);
      const png = await encode('image/png');
      if (png.size <= MAX_PHOTO_BYTES)
        return new File([png], `${baseName(file.name)}.png`, { type: 'image/png' });
    }
    // JPEG has no transparency: white behind it (not black).
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(loaded.image as never, 0, 0, size.width, size.height);
    const jpeg = await encode('image/jpeg', PHOTO_JPEG_QUALITY);
    return new File([jpeg], `${baseName(file.name)}.jpg`, { type: 'image/jpeg' });
  } finally {
    loaded.close();
  }
}

/** Is this the server saying "the file is too big" (413 / FILE_TOO_LARGE)? */
export function isTooLarge(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 413 || error.code === 'FILE_TOO_LARGE');
}

/**
 * The message for a failed upload: "This photo is too large. Please choose one under 5 MB." for
 * a file over the limit, otherwise the server's own message.
 */
export function uploadErrorMessage(
  error: unknown,
  what: 'photo' | 'logo' | 'receipt' = 'photo',
  maxMb = MAX_PHOTO_MB,
): string {
  if (isTooLarge(error)) return `This ${what} is too large. Please choose one under ${maxMb} MB.`;
  if (error instanceof Error && !(error instanceof ApiError) && error.name === 'Error')
    return error.message;
  return errorMessage(error);
}
