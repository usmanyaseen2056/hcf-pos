/**
 * Expectations are written in shop wall-clock time, not fixed UTC offsets: the time-zone database
 * changes (e.g. tzdata 2026e has Alberta on Mountain Daylight Time all year), and the app must simply
 * follow it.
 */
import { describe, expect, it } from 'vitest';
import { localParts, nextDailyCutoff, shopDate, zonedTimeToUtc } from './shop-time.js';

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
});
