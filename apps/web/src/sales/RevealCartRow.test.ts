import { describe, expect, it } from 'vitest';
import { revealInBox } from './PosPage';

/** A fake list box (top 100, bottom 500) and a row at the given place, relative to it. */
function fake(rowTop: number, rowBottom: number) {
  const box = {
    scrollTop: 0,
    getBoundingClientRect: () => ({ top: 100, bottom: 500 }),
  } as unknown as HTMLElement;
  const row = {
    getBoundingClientRect: () => ({ top: rowTop, bottom: rowBottom }),
  } as unknown as HTMLElement;
  return { box, row };
}

describe('POS cart: the selected row is scrolled fully into view (owner 2026-12-28)', () => {
  it('a row cut off at the bottom scrolls up until its buttons show', () => {
    const { box, row } = fake(460, 560);
    revealInBox(box, row);
    expect(box.scrollTop).toBe(62);
  });
  it('a row above the list scrolls down to its top', () => {
    const { box, row } = fake(40, 90);
    revealInBox(box, row);
    expect(box.scrollTop).toBe(-62);
  });
  it('a row already in view does not move', () => {
    const { box, row } = fake(200, 300);
    revealInBox(box, row);
    expect(box.scrollTop).toBe(0);
  });
  it('a row taller than the list shows its top', () => {
    const { box, row } = fake(300, 800);
    revealInBox(box, row);
    expect(box.scrollTop).toBe(198);
  });
});
