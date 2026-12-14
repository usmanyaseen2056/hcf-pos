import { DEFAULT_TIME_ZONE } from '@hcf/core';

/**
 * Times are stored in UTC and shown in the shop's time zone, which comes from Business settings
 * (CLAUDE.md rules 12 and 16) — never from the computer's own setting. Dates (today, the day of a
 * sale) come from shopDate / shopDateTime in @hcf/core; here are only the longer texts.
 */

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

/** "Good morning" / "Good afternoon" / "Good evening" in shop time. */
export function greeting(date: Date, timeZone = DEFAULT_TIME_ZONE): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-CA', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(date),
  );
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}
