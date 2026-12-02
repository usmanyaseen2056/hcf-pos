import { describe, expect, it } from 'vitest';
import {
  formatDimensions,
  isInches,
  parseDimensions,
  pieceDetail,
  pieceDetailProblem,
  titleCase,
} from './product.js';

describe('finish names in Title Case (owner testing B6)', () => {
  it('capitalises each word and keeps the rest as typed', () => {
    expect(titleCase('grey')).toBe('Grey');
    expect(titleCase('  white   marble / gold ')).toBe('White Marble / Gold');
    expect(titleCase('dark-oak (matte)')).toBe('Dark-Oak (Matte)');
    expect(titleCase('LED walnut')).toBe('LED Walnut');
    expect(titleCase('éclair')).toBe('Éclair');
  });
});

describe('dimensions W × D × H in inches (owner testing B7)', () => {
  it('formats three numbers the same way everywhere', () => {
    expect(formatDimensions({ width: '88', depth: '35.50', height: '031' })).toBe(
      '88 × 35.5 × 31 in',
    );
  });

  it('reads the stored text and common ways of typing it', () => {
    const d = { width: '88', depth: '35', height: '31' };
    expect(parseDimensions('88 × 35 × 31 in')).toEqual(d);
    expect(parseDimensions('88x35x31')).toEqual(d);
    expect(parseDimensions('88 X 35 X 31 inches')).toEqual(d);
    expect(parseDimensions('88*35*31"')).toEqual(d);
  });

  it('refuses anything that is not three sizes in inches', () => {
    expect(parseDimensions('88 × 35')).toBeNull();
    expect(parseDimensions('wide × 35 × 31')).toBeNull();
    expect(parseDimensions('0 × 35 × 31')).toBeNull();
    expect(isInches('12.345')).toBe(false);
    expect(isInches('1000')).toBe(false);
    expect(isInches('18.5')).toBe(true);
  });
});

describe('a piece: W × D × H, or a size for categories like Beds (owner testing, Phases 05/06)', () => {
  const dims = { usesDimensions: true, sizeOptions: [] };
  const beds = { usesDimensions: false, sizeOptions: ['Single', 'Double', 'Queen', 'King/Master'] };
  it('keeps dimensions as "W × D × H in" and sizes from the list', () => {
    expect(pieceDetail('88x35x31', dims)).toBe('88 × 35 × 31 in');
    expect(pieceDetail('queen', beds)).toBe('Queen');
    expect(pieceDetail('  ', beds)).toBeNull();
    expect(pieceDetail(null, dims)).toBeNull();
  });
  it('refuses what does not fit the category, with a clear message', () => {
    expect(pieceDetail('88x35x31', beds)).toBeUndefined();
    expect(pieceDetail('Queen', dims)).toBeUndefined();
    expect(pieceDetailProblem('Huge', beds)).toBe(
      'Size "Huge" must be one of: Single, Double, Queen, King/Master',
    );
    expect(pieceDetailProblem('18 by 18', dims)).toBe(
      'Dimensions "18 by 18" must be width × depth × height in inches, e.g. 88 × 35 × 31',
    );
  });
});
