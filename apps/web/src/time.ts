/** All times are shown in the shop's time zone (stored in UTC). */
export const SHOP_TIME_ZONE = 'America/Edmonton';

/** "Sunday, November 22, 2026" in Calgary time. */
export function formatLongDate(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: SHOP_TIME_ZONE,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

/** "Nov 22, 2026, 8:30 AM" in Calgary time. */
export function formatDateTime(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: SHOP_TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}
