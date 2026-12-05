import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api/client';
import {
  photoTypeProblem,
  shrinkPhoto,
  shrunkSize,
  uploadErrorMessage,
  type PhotoCanvas,
} from './photo';

const MB = 1024 * 1024;
const file = (name: string, type: string, bytes: number) =>
  new File([new Uint8Array(bytes)], name, { type });

/** A stand-in for the browser canvas: records what was drawn and returns `outBytes`-long blobs. */
function fakeCanvas(width: number, height: number, outBytes: (type: string) => number) {
  const calls = {
    loads: 0,
    canvas: [] as { width: number; height: number }[],
    fills: [] as unknown[],
    draws: [] as number[][],
    encodes: [] as { type: string; quality: number | undefined }[],
    closed: 0,
  };
  const draw: PhotoCanvas = {
    load() {
      calls.loads += 1;
      return Promise.resolve({ width, height, image: {}, close: () => (calls.closed += 1) });
    },
    canvas(w, h) {
      calls.canvas.push({ width: w, height: h });
      const ctx = {
        fillStyle: '' as unknown,
        fillRect: () => calls.fills.push(ctx.fillStyle),
        drawImage: (_i: never, x: number, y: number, dw: number, dh: number) =>
          calls.draws.push([x, y, dw, dh]),
      };
      return {
        getContext: () => ctx,
        toBlob: (done, type, quality) => {
          calls.encodes.push({ type, quality });
          done(new Blob([new Uint8Array(outBytes(type))], { type }));
        },
      };
    },
  };
  return { draw, calls };
}

describe('photo type check (before anything is saved)', () => {
  it('takes JPG and PNG, by type or by name', () => {
    expect(photoTypeProblem(file('sofa.jpg', 'image/jpeg', 10))).toBeNull();
    expect(photoTypeProblem(file('sofa.png', 'image/png', 10))).toBeNull();
    expect(photoTypeProblem(file('sofa.JPEG', '', 10))).toBeNull();
  });
  it('refuses other files with a plain message', () => {
    expect(photoTypeProblem(file('list.pdf', 'application/pdf', 10))).toBe(
      'Please choose a photo as JPG or PNG.',
    );
    expect(photoTypeProblem(file('IMG_0001.HEIC', 'image/heic', 10))).toBe(
      'This photo is in iPhone format (HEIC). Please choose a JPG or PNG photo.',
    );
  });
});

describe('shrinkPhoto (longest side 1600 px, JPEG 85 %)', () => {
  it('makes a 12 MB 4000 × 3000 phone photo a 1600 × 1200 JPEG', async () => {
    const { draw, calls } = fakeCanvas(4000, 3000, () => 450_000);
    const out = await shrinkPhoto(file('IMG_2041.jpg', 'image/jpeg', 12 * MB), draw);
    expect(calls.canvas).toEqual([{ width: 1600, height: 1200 }]);
    expect(calls.draws).toEqual([[0, 0, 1600, 1200]]);
    expect(calls.fills).toEqual(['#ffffff']); // white behind, never black
    expect(calls.encodes).toEqual([{ type: 'image/jpeg', quality: 0.85 }]);
    expect(out.type).toBe('image/jpeg');
    expect(out.name).toBe('IMG_2041.jpg');
    expect(out.size).toBe(450_000);
    expect(calls.closed).toBe(1);
  });

  it('keeps the shape of a tall photo and never makes a small one bigger', () => {
    expect(shrunkSize(3024, 4032)).toEqual({ width: 1200, height: 1600 });
    expect(shrunkSize(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('sends a PNG under 5 MB as it is (transparency kept)', async () => {
    const { draw, calls } = fakeCanvas(2000, 2000, () => 1);
    const png = file('logo.png', 'image/png', 2 * MB);
    expect(await shrinkPhoto(png, draw)).toBe(png);
    expect(calls.loads).toBe(0);
  });

  it('makes a big PNG smaller and keeps it PNG when that is enough', async () => {
    const { draw, calls } = fakeCanvas(5000, 2500, () => 3 * MB);
    const out = await shrinkPhoto(file('chair.png', 'image/png', 9 * MB), draw);
    expect(out.type).toBe('image/png');
    expect(out.name).toBe('chair.png');
    expect(calls.canvas).toEqual([{ width: 1600, height: 800 }]);
    expect(calls.encodes.map((e) => e.type)).toEqual(['image/png']);
  });

  it('a big PNG still over 5 MB becomes a JPEG', async () => {
    const { draw, calls } = fakeCanvas(5000, 2500, (type) =>
      type === 'image/png' ? 6 * MB : 400_000,
    );
    const out = await shrinkPhoto(file('chair.png', 'image/png', 9 * MB), draw);
    expect(out.type).toBe('image/jpeg');
    expect(out.name).toBe('chair.jpg');
    expect(calls.encodes.map((e) => e.type)).toEqual(['image/png', 'image/jpeg']);
  });

  it('a file that is not really a photo: a message for people', async () => {
    const draw: PhotoCanvas = {
      load: vi.fn(() => Promise.reject(new Error('decode failed'))),
      canvas: vi.fn(),
    };
    await expect(shrinkPhoto(file('x.jpg', 'image/jpeg', 100), draw)).rejects.toThrow(
      'This photo could not be opened. Please choose another JPG or PNG photo.',
    );
  });
});

describe('upload messages', () => {
  it('413 / FILE_TOO_LARGE → "too large, under 5 MB" (photo, receipt) or 2 MB (logo)', () => {
    const big = new ApiError(413, 'FILE_TOO_LARGE', 'File too large');
    expect(uploadErrorMessage(big)).toBe('This photo is too large. Please choose one under 5 MB.');
    expect(uploadErrorMessage(new ApiError(400, 'FILE_TOO_LARGE', 'x'), 'receipt')).toBe(
      'This receipt is too large. Please choose one under 5 MB.',
    );
    expect(uploadErrorMessage(big, 'logo', 2)).toBe(
      'This logo is too large. Please choose one under 2 MB.',
    );
  });
  it('other errors: the server message, or our own message', () => {
    expect(
      uploadErrorMessage(
        new ApiError(400, 'PHOTO_NOT_ALLOWED', 'Please upload a photo as PNG or JPG.'),
      ),
    ).toBe('Please upload a photo as PNG or JPG.');
    expect(uploadErrorMessage(new Error('This photo could not be opened.'))).toBe(
      'This photo could not be opened.',
    );
  });
});
