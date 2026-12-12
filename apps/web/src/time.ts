/**
 * Times are stored in UTC and shown in the shop's time zone, which comes from Business settings
 * (CLAUDE.md rules 12 and 16) — never from the computer's own setting.
 */
export const DEFAULT_TIME_ZONE = 'America/Edmonton';

/** "Sunday, November 22, 2026" in the shop's time zone. */
export function formatLongDate(date: Date, timeZone = DEFAULT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

/** "Nov 22, 2026, 8:30 AM" in the shop's time zone. */
export function formatDateTime(date: Date, timeZone = DEFAULT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

/** "2026-11-22 10:44", like the activity log mock-up. */
export function formatLogTime(date: Date, timeZone = DEFAULT_TIME_ZONE): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** "Good morning" / "Good afternoon" / "Good evening" in shop time. */
export function greeting(date: Date, timeZone = DEFAULT_TIME_ZONE): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-CA', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(date),
  );
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/** The shop's local date "YYYY-MM-DD" (e.g. the earliest start date for a new tax rate). */
export function shopToday(date: Date, timeZone = DEFAULT_TIME_ZONE): string {
  return formatLogTime(date, timeZone).slice(0, 10);
}

/** "2026-12-11" + 30 → "2027-01-10" (calendar days). */
export function addDaysTo(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
