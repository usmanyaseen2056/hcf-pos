import type { Response } from 'express';

/** Send an uploaded image so that it can only ever be shown as a picture (no scripts, no sniffing). */
export function sendImage(res: Response, image: { bytes: Buffer; mimeType: string }): void {
  res.setHeader('Content-Type', image.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  );
  res.setHeader('Cache-Control', 'no-cache');
  res.send(image.bytes);
}
