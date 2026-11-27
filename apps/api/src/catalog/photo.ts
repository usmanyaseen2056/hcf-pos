import { HttpStatus } from '@nestjs/common';
import { AppError } from '../common/app-error.js';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** Product photos: PNG or JPG only (checked from the file's contents, not its name), up to 5 MB. */
export function checkPhoto(bytes: Buffer): {
  mimeType: 'image/png' | 'image/jpeg';
  extension: 'png' | 'jpg';
} {
  const refuse = (message: string) =>
    new AppError('PHOTO_NOT_ALLOWED', message, HttpStatus.BAD_REQUEST);
  if (bytes.length === 0) throw refuse('The file is empty.');
  if (bytes.length > MAX_PHOTO_BYTES) throw refuse('The photo must be 5 MB or smaller.');
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((b, i) => bytes[i] === b)) return { mimeType: 'image/png', extension: 'png' };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  throw refuse('Please upload a photo as PNG or JPG.');
}
