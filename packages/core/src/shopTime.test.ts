/**
 * Expectations are written in shop wall-clock time, not fixed UTC offsets: the time-zone database
 * changes (e.g. tzdata 2026e has Alberta on Mountain Daylight Time all year), and the app must simply
 * follow it.
 */
import { describe, expect, it } from 'vitest';
import {
  addDays,
  columnDay,
  dayColumn,
  daysBetween,
  localParts,
  monthOf,
  nextDailyCutoff,
  shopDate,
  shopDateTime,
  startOfShopDay,
  weekdayIndex,
  weekOf,
  zonedTimeToUtc,
} from './shopTime.js';

const TZ = 'America/Edmonton';
const HOUR = 3600 * 1000;

/** Wall-clock "YYYY-MM-DD HH:MM" of an instant in the shop's zone. */
function wall(instant: Date, timeZone = TZ): string {
  const p = localParts(instant, timeZone);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}`;
}

/** The instant the shop's clock shows this wall time. */
const at = (y: number, m: number, d: number, h: number, min = 0, timeZone = TZ) =>
  zonedTimeToUtc({ year: y, month: m, day: d, hour: h, minute: min }, timeZone);

describe('shop time', () => {
  it('a session started on a Thursday evening ends at 04:00 Friday morning shop time', () => {
    expect(wall(nextDailyCutoff(at(2026, 11, 26, 22), TZ))).toBe('2026-11-27 04:00');
  });

  it('signed in at 02:30 → ends at 04:00 the same morning; at 04:00 exactly → the next morning', () => {
    expect(wall(nextDailyCutoff(at(2026, 11, 27, 2, 30), TZ))).toBe('2026-11-27 04:00');
    expect(wall(nextDailyCutoff(at(2026, 11, 27, 4), TZ))).toBe('2026-11-28 04:00');
  });

  it('a session never lasts more than 24 hours and always ends in the future', () => {
    for (const start of [
      at(2026, 3, 8, 1),
      at(2026, 6, 15, 12),
      at(2026, 11, 1, 1, 30),
      at(2026, 12, 31, 23, 59),
    ]) {
      const end = nextDailyCutoff(start, TZ);
      expect(end.getTime()).toBeGreaterThan(start.getTime());
      expect(end.getTime() - start.getTime()).toBeLessThanOrEqual(25 * HOUR); // 25 h only across a DST change
      expect(wall(end).endsWith('04:00')).toBe(true);
    }
  });

  it('follows the time zone from settings, not the computer (Toronto observes daylight saving time)', () => {
    expect(
      wall(
        nextDailyCutoff(at(2026, 7, 1, 12, 0, 'America/Toronto'), 'America/Toronto'),
        'America/Toronto',
      ),
    ).toBe('2026-07-02 04:00');
    expect(
      wall(
        nextDailyCutoff(at(2026, 12, 1, 12, 0, 'America/Toronto'), 'America/Toronto'),
        'America/Toronto',
      ),
    ).toBe('2026-12-02 04:00');
  });

  it('converts wall time to UTC and back, and gives the shop date', () => {
    const lateNye = at(2026, 12, 31, 23, 30);
    expect(wall(lateNye)).toBe('2026-12-31 23:30');
    expect(shopDate(lateNye, TZ)).toBe('2026-12-31');
    expect(lateNye.getUTCDate()).toBe(1); // already 1 January in UTC
  });

  it('11:30 pm: still today in the shop, whatever time zone the computer is in', () => {
    const before = process.env.TZ;
    try {
      for (const computer of ['UTC', 'Asia/Karachi', 'Pacific/Kiritimati', 'Pacific/Honolulu']) {
        process.env.TZ = computer;
        const late = at(2026, 12, 13, 23, 30);
        expect(shopDate(late, TZ)).toBe('2026-12-13');
        expect(shopDateTime(late, TZ)).toBe('2026-12-13 23:30');
        expect(late.toISOString().slice(0, 10)).toBe('2026-12-14'); // the old, wrong way
        // The day's limits: 11:30 pm is inside, 12:00 am the next day is not.
        expect(startOfShopDay('2026-12-13', TZ).getTime()).toBeLessThan(late.getTime());
        expect(startOfShopDay('2026-12-14', TZ).getTime() - late.getTime()).toBe(30 * 60 * 1000);
        expect(columnDay(dayColumn('2026-12-13'))).toBe('2026-12-13');
        expect(weekOf('2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it('no time zone set (or an empty one) = Calgary', () => {
    const late = at(2026, 12, 13, 23, 30);
    expect([shopDate(late), shopDate(late, null), shopDate(late, '')]).toEqual(
      Array(3).fill('2026-12-13'),
    );
  });
});

describe('dates without a time', () => {
  it('date columns: to text and back; empty stays empty', () => {
    expect(dayColumn('2026-12-13').toISOString()).toBe('2026-12-13T00:00:00.000Z');
    expect([columnDay(null), columnDay(undefined)]).toEqual([null, null]);
    expect([dayColumn(null), dayColumn('')]).toEqual([null, null]);
  });

  it('adds and counts days across months, years and leap days', () => {
    expect(addDays('2026-12-03', 1)).toBe('2026-12-04');
    expect(addDays('2026-12-11', 30)).toBe('2027-01-10');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(daysBetween('2026-12-13', '2027-01-01')).toBe(19);
  });

  it('weeks are Monday to Sunday; months end on their last day', () => {
    expect([weekdayIndex('2026-12-07'), weekdayIndex('2026-12-13')]).toEqual([0, 6]);
    expect(weekOf('2026-12-31')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(monthOf('2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});
