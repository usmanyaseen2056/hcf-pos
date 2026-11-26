/**
 * Shop-time helpers. Times are stored in UTC; the shop's day follows the business time zone
 * (BusinessSettings.timeZone, default America/Edmonton) — never the computer's own setting.
 */

export const DEFAULT_TIME_ZONE = 'America/Edmonton';

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** The wall-clock date and time of `instant` in `timeZone`. */
export function localParts(instant: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/** The UTC instant at which the clock on the wall in `timeZone` shows the given date and time. */
export function zonedTimeToUtc(
  local: Omit<LocalParts, 'second'> & { second?: number },
  timeZone: string,
): Date {
  const wanted = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second ?? 0,
  );
  // Start from the wall time read as UTC, then correct by the zone's offset (twice, for DST edges).
  let guess = wanted;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(guess), timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += wanted - shown;
  }
  return new Date(guess);
}

/**
 * The next time the shop's wall clock shows `hour`:00 after `now` (default 04:00).
 * Sessions end then, so nobody is signed out in the middle of a shift.
 */
export function nextDailyCutoff(now: Date, timeZone: string, hour = 4): Date {
  const today = localParts(now, timeZone);
  const cutoffToday = zonedTimeToUtc({ ...today, hour, minute: 0, second: 0 }, timeZone);
  if (cutoffToday.getTime() > now.getTime()) return cutoffToday;
  // Tomorrow's date in the shop (add a day at noon to stay clear of DST changes).
  const noonToday = zonedTimeToUtc({ ...today, hour: 12, minute: 0, second: 0 }, timeZone);
  const tomorrow = localParts(new Date(noonToday.getTime() + 24 * 3600 * 1000), timeZone);
  return zonedTimeToUtc({ ...tomorrow, hour, minute: 0, second: 0 }, timeZone);
}

/** "YYYY-MM-DD" of `instant` in the shop's time zone. */
export function shopDate(instant: Date, timeZone: string): string {
  const p = localParts(instant, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
