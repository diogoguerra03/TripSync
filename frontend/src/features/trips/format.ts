import {
  compareParts,
  daysBetween,
  parseDateRange,
  parseIsoParts,
  todayParts,
  tripDuration,
  weekdayOf,
  type IsoParts,
} from './dates';
import type { TripStatus } from './types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Formatted by hand, not with Intl and the device locale: the static web export is rendered on a
// server whose locale differs from the browser's, which would break hydration.
function formatDay(date: Date, withYear: boolean): string {
  const text = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return withYear ? `${text} ${date.getFullYear()}` : text;
}

/**
 * e.g. "12 Mar - 18 Mar 2027". Falls back to the raw strings ("start - end") if either date is
 * invalid or the end is before the start, rather than showing a misleading range.
 */
export function formatDateRange(startIso: string, endIso: string): string {
  const range = parseDateRange(startIso, endIso);
  if (!range) return `${startIso} - ${endIso}`;

  const sameYear = range.start.getFullYear() === range.end.getFullYear();
  return `${formatDay(range.start, !sameYear)} - ${formatDay(range.end, true)}`;
}

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

export { WEEKDAYS };

/** e.g. "Fri 12 Mar 2027" for an echo under a date field, or null when `iso` is not a date. */
export function formatShortDate(iso: string): string | null {
  const p = parseIsoParts(iso);
  if (!p) return null;
  return `${WEEKDAYS[weekdayOf(p)]} ${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
}

/** e.g. "Friday 12 March 2027", the spoken form used as an accessibility label. */
export function formatLongDate(p: IsoParts): string {
  return `${WEEKDAY_NAMES[weekdayOf(p)]} ${p.d} ${MONTH_NAMES[p.m - 1]} ${p.y}`;
}

/** e.g. "7 days · 6 nights", "1 day", or null when the dates cannot be trusted. */
export function formatDuration(startIso: string, endIso: string): string | null {
  const duration = tripDuration(startIso, endIso);
  if (!duration) return null;
  const { days, nights } = duration;
  if (nights === 0) return '1 day';
  return `${days} days · ${nights} ${nights === 1 ? 'night' : 'nights'}`;
}

/**
 * Where a trip stands on `now`'s calendar day, in a few words: "Day 3 of 8" while it is under way,
 * "Starts tomorrow" / "Starts in 12 days" before it, and null once it is over or when its dates
 * cannot be trusted. Whole calendar days (integers), so neither the time of day, daylight saving
 * nor the time zone can move the answer; the same definition as `getTripStatus`.
 */
export function formatTripTiming(startIso: string, endIso: string, now: Date): string | null {
  const start = parseIsoParts(startIso);
  const end = parseIsoParts(endIso);
  if (!start || !end || compareParts(end, start) < 0) return null;
  const today = todayParts(now);
  if (compareParts(end, today) < 0) return null;
  if (compareParts(start, today) <= 0) {
    return `Day ${daysBetween(start, today) + 1} of ${daysBetween(start, end) + 1}`;
  }
  const until = daysBetween(today, start);
  return until === 1 ? 'Starts tomorrow' : `Starts in ${until} days`;
}

/**
 * A UTC instant (ISO string) in the device's time zone, e.g. "12 Mar 2027, 14:05", or null when it
 * is not a date. Formatted by hand for the same reason as the other helpers here.
 */
export function formatInstant(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${formatDay(date, true)}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A UTC instant as a long date in the device's time zone, e.g. "24 December 2026", or null when it is not a date. */
export function formatLongInstant(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getDate()} ${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

/** The words for a trip's status; the same on the cards and on the trip's page. */
export const TRIP_STATUS_LABEL: Record<TripStatus, string> = {
  upcoming: 'Upcoming',
  active: 'Active',
  past: 'Past',
};
