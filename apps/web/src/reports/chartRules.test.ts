import { describe, expect, it } from 'vitest';
import { addDays } from '@hcf/core';
import { axisTicks, changeBadge, chartBars, compactMoney, shownLabels } from './chartRules';

const days = (from: string, n: number, sales = '10.00') =>
  Array.from({ length: n }, (_, k) => ({ day: addDays(from, k), sales, invoices: 1 }));
const labels = (from: string, n: number) => chartBars(days(from, n)).map((b) => b.label);
const numbers = (from: string, n: number) => labels(from, n).filter(Boolean).join(' ');

describe('bars and labels by the length of the period', () => {
  it('up to 7 days: weekday and number under every bar', () => {
    expect(labels('2026-12-07', 7)).toEqual([
      'Mon 7',
      'Tue 8',
      'Wed 9',
      'Thu 10',
      'Fri 11',
      'Sat 12',
      'Sun 13',
    ]);
    expect(labels('2026-12-12', 1)).toEqual(['Sat 12']);
  });
  it('8–31 days: every 5th day, the first and the last', () => {
    expect(numbers('2026-12-01', 31)).toBe('1 5 10 15 20 25 31');
    expect(numbers('2026-11-01', 30)).toBe('1 5 10 15 20 25 30');
    expect(numbers('2027-02-01', 28)).toBe('1 5 10 15 20 25 28');
    expect(numbers('2026-12-04', 10)).toBe('4 10 13'); // 5 is right next to 4
    expect(labels('2026-12-01', 31)).toHaveLength(31);
  });
  it('32–90 days: one bar per week', () => {
    const bars = chartBars(days('2026-12-01', 32));
    expect(bars.map((b) => b.label)).toEqual(['Dec 1', 'Dec 8', 'Dec 15', 'Dec 22', 'Dec 29']);
    expect(bars.map((b) => b.value)).toEqual(['70.00', '70.00', '70.00', '70.00', '40.00']);
    expect(bars[0]!.tooltip).toBe('Dec 1 – Dec 7 · $70.00 · 7 sales');
    expect(chartBars(days('2026-10-01', 90))).toHaveLength(13);
  });
  it('more than 90 days: one bar per month, also when the period starts in the middle', () => {
    const bars = chartBars(days('2026-07-15', 170)); // Jul 15 – Dec 31
    expect(bars.map((b) => b.label)).toEqual(['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
    expect(bars[0]!.tooltip).toBe('Jul 15 – Jul 31 · $170.00 · 17 sales');
    expect(bars[1]!.tooltip).toBe('Aug 2026 · $310.00 · 31 sales');
  });
  it('tooltip of a day', () => {
    const [bar] = chartBars([{ day: '2026-12-12', sales: '6120.45', invoices: 8 }]);
    expect(bar!.tooltip).toBe('Sat, Dec 12 · $6,120.45 · 8 sales');
    expect(chartBars(days('2026-12-12', 1))[0]!.tooltip).toMatch(/1 sale$/);
  });
});

describe('labels never touch', () => {
  it('hides every other label until they fit', () => {
    const week = labels('2026-12-07', 7);
    expect([...shownLabels(week, 700)]).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect([...shownLabels(week, 280)]).toEqual([0, 2, 4, 6]);
    expect([...shownLabels(week, 120)]).toEqual([0, 4]);
    const month = labels('2026-12-01', 31);
    expect([...shownLabels(month, 400)]).toEqual([0, 4, 9, 14, 19, 24, 30]);
    expect([...shownLabels(month, 100)]).toEqual([0, 9, 19, 30]);
    expect([...shownLabels(month, 60)]).toEqual([0, 19]);
  });
});

describe('gridlines', () => {
  it('3–4 round steps that cover the highest bar', () => {
    expect(axisTicks(['5900.00', '0.00'])).toEqual([0, 2000, 4000, 6000]);
    expect(axisTicks(['6120.45'])).toEqual([0, 2000, 4000, 6000, 8000]);
    expect(axisTicks(['45.99'])).toEqual([0, 20, 40, 60]);
    expect(axisTicks(['0.00'])).toEqual([0]);
    for (const v of [11, 99, 100, 101, 999.99, 2500.01, 8100, 10_100, 123_456, 7_000_000]) {
      const t = axisTicks([v.toFixed(2)]);
      expect(t.length - 1, String(v)).toBeGreaterThanOrEqual(3);
      expect(t.length - 1, String(v)).toBeLessThanOrEqual(4);
      expect(t[t.length - 1]).toBeGreaterThanOrEqual(v);
    }
  });
  it('goes below $0 for a day with more returns than sales', () => {
    expect(axisTicks(['5900.00', '-300.00'])).toEqual([-2000, 0, 2000, 4000, 6000]);
  });
  it('short amounts', () => {
    expect([0, 500, 2000, 2500, 1_500_000, -2000].map(compactMoney)).toEqual([
      '$0',
      '$500',
      '$2k',
      '$2.5k',
      '$1.5M',
      '-$2k',
    ]);
  });
});

describe('comparison badge', () => {
  const text = (pct: string | null, current: string, previous?: string) =>
    changeBadge({ pct, current, ...(previous === undefined ? {} : { previous }) })?.text ?? null;
  it('a normal change', () => {
    expect(text('8', '1080.00', '1000.00')).toBe('▲ 8%');
    expect(text('-25', '750.00', '1000.00')).toBe('▼ 25%');
  });
  it('"New" when the period before was $0, below it, or under 5% of this one', () => {
    expect(text(null, '5000.00', '0.00')).toBe('New');
    expect(text('1100', '1000.00', '-100.00')).toBe('New');
    expect(text('1911', '1000.00', '49.73')).toBe('New');
    expect(text('1900', '1000.00', '50.00')).toBe('▲ >999%');
  });
  it('never more than 999%', () => {
    expect(text('999', '1099.00', '100.00')).toBe('▲ 999%');
    expect(text('1000', '1100.00', '100.00')).toBe('▲ >999%');
    expect(text('-1500', '-1400.00', '100.00')).toBe('▼ >999%');
  });
  it('dashboards only have the percentage: the same answers', () => {
    expect(text(null, '50.00')).toBe('New');
    expect(text('38367', '3846.00')).toBe('New');
    expect(text('1200', '1300.00')).toBe('▲ >999%');
  });
  it('nothing now and nothing before: no badge', () => {
    expect(text(null, '0.00', '0.00')).toBeNull();
    expect(text('-100', '0.00', '500.00')).toBe('▼ 100%');
  });
});
