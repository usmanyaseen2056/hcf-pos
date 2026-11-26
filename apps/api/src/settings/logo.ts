import { HttpStatus } from '@nestjs/common';
import { AppError } from '../common/app-error.js';

export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export type LogoType = {
  mimeType: 'image/png' | 'image/jpeg' | 'image/svg+xml';
  extension: 'png' | 'jpg' | 'svg';
};

const refuse = (message: string) =>
  new AppError('LOGO_NOT_ALLOWED', message, HttpStatus.BAD_REQUEST);

/**
 * Accept only PNG, JPG and safe SVG logos (owner decision, Phase 03), at most 2 MB.
 * The file's real contents decide the type, not its name. SVG files can carry scripts, so any SVG
 * with scripts, event handlers, embedded HTML, external links or entities is refused; logos are also
 * served with a "no scripts" policy and only shown as an <img>.
 */
export function checkLogo(bytes: Buffer): LogoType {
  if (bytes.length === 0) throw refuse('The file is empty.');
  if (bytes.length > MAX_LOGO_BYTES) throw refuse('The logo must be 2 MB or smaller.');

  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((b, i) => bytes[i] === b)) return { mimeType: 'image/png', extension: 'png' };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return { mimeType: 'image/jpeg', extension: 'jpg' };

  const text = bytes.toString('utf8');
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text)) {
    const unsafe = [
      /<script/i,
      /<foreignObject/i,
      /<iframe|<embed|<object/i,
      /\son[a-z]+\s*=/i,
      /javascript:/i,
      /<!ENTITY|<!DOCTYPE/i,
      /\b(?:xlink:)?href\s*=\s*["']\s*(?!#)/i,
      /url\(\s*["']?\s*(?!#)/i,
      /@import/i,
    ];
    if (unsafe.some((pattern) => pattern.test(text))) {
      throw refuse(
        'This SVG contains scripts or links to other files. Please export a plain SVG, PNG or JPG.',
      );
    }
    return { mimeType: 'image/svg+xml', extension: 'svg' };
  }
  throw refuse('Please upload a PNG, JPG or SVG image.');
}
