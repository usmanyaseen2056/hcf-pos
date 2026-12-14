/**
 * The shop's dates (CLAUDE.md rule 12). The ONLY place that turns a moment in time into a calendar
 * date, used by the API and the screens. Moments are stored in UTC; the shop's day follows the
 * business time zone (BusinessSettings.timeZone), never UTC and never the computer's own setting:
 * 11:30 pm in Calgary is already tomorrow in UTC.
 *
 *   a moment (issuedAt, receivedAt, now)        → shopDate(moment, timeZone)
 *   a date column (@db.Date: due date, paid on) → columnDay(value)   no time zone, it IS a date
 *   "2026-12-13" to save in a date column       → dayColumn(day)
 *
 * ESLint refuses the old shortcuts (toISOString().slice(0, 10) and the like) everywhere else.
 */

export const DEFAULT_TIME_ZONE = 'America/Edmonton';

/** The shop's time zone; empty or not set = the default. */
type Zone = string | null | undefined;

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const DAY_MS = 24 * 3600 * 1000;
const two = (n: number) => String(n).padStart(2, '0');

/** Making a formatter is slow and reports convert thousands of dates, so one is kept per zone. */
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The wall-clock date and time of `instant` in the shop. */
export function localParts(instant: Date, timeZone?: Zone): LocalParts {
  const parts = formatter(timeZone || DEFAULT_TIME_ZONE).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/** "2026-12-13": the shop's calendar date at `instant`. Today = shopDate(now, timeZone). */
export function shopDate(instant: Date, timeZone?: Zone): string {
  const p = localParts(instant, timeZone);
  return `${p.year}-${two(p.month)}-${two(p.day)}`;
}

/** "2026-12-13 23:30": the shop's date and time at `instant`. */
export function shopDateTime(instant: Date, timeZone?: Zone): string {
  const p = localParts(instant, timeZone);
  return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}`;
}

/** The UTC instant at which the clock on the shop's wall shows the given date and time. */
export function zonedTimeToUtc(
  local: Omit<LocalParts, 'second'> & { second?: number },
  timeZone?: Zone,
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

/** The UTC instant at which the shop's day starts (00:00 on the wall). */
export function startOfShopDay(day: string, timeZone?: Zone): Date {
  const [year, month, d] = day.split('-').map(Number) as [number, number, number];
  return zonedTimeToUtc({ year, month, day: d, hour: 0, minute: 0 }, timeZone);
}

/**
 * The next time the shop's wall clock shows `hour`:00 after `now` (default 04:00).
 * Sessions end then, so nobody is signed out in the middle of a shift.
 */
export function nextDailyCutoff(now: Date, timeZone?: Zone, hour = 4): Date {
  const at = (day: string) => {
    const [year, month, d] = day.split('-').map(Number) as [number, number, number];
    return zonedTimeToUtc({ year, month, day: d, hour, minute: 0 }, timeZone);
  };
  const today = shopDate(now, timeZone);
  const cutoff = at(today);
  return cutoff.getTime() > now.getTime() ? cutoff : at(addDays(today, 1));
}

// ---------------------------------------------------------------------------
// Dates without a time ("2026-12-13"). No time zone is involved from here on.

/** A date column (kept as midnight UTC) → "2026-12-13". Never for a moment: use shopDate. */
export function columnDay(value: Date): string;
export function columnDay(value: Date | null | undefined): string | null;
export function columnDay(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/** "2026-12-13" → the value to save in (or compare with) a date column. */
export function dayColumn(day: string): Date;
export function dayColumn(day: string | null | undefined): Date | null;
export function dayColumn(day: string | null | undefined): Date | null {
  return day ? new Date(`${day}T00:00:00Z`) : null;
}

/** "2026-12-03" + 1 → "2026-12-04". */
export function addDays(day: string, n: number): string {
  return columnDay(new Date(dayColumn(day).getTime() + n * DAY_MS));
}

/** Calendar days from one date to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((dayColumn(to).getTime() - dayColumn(from).getTime()) / DAY_MS);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(day: string): number {
  return (dayColumn(day).getUTCDay() + 6) % 7;
}

/** Monday to Sunday of the week with this date. */
export function weekOf(day: string): { from: string; to: string } {
  const from = addDays(day, -weekdayIndex(day));
  return { from, to: addDays(from, 6) };
}

/** The first and last date of the month with this date. */
export function monthOf(day: string): { from: string; to: string } {
  const [y, m] = day.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${two(m)}-01`, to: `${y}-${two(m)}-${two(last)}` };
}
