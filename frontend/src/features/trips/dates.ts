import type { TripStatus } from './types';

/**
 * Calendar dates are handled in two ways here:
 *
 * - `IsoParts` helpers (`parseIsoParts`, `daysBetween`, `addDays`, ...) work on plain {y, m, d}
 *   integers and a day number, never on `Date`, so the result cannot depend on the device time
 *   zone or on daylight saving changes. Form validation and the date picker use these.
 * - `parseIsoDate` and `parseDateRange` return local `Date`s and are kept for display code.
 */
export type IsoParts = { y: number; m: number; d: number };

const ISO_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
}

/** Strict `YYYY-MM-DD` to integers. Null for malformed text and for dates that do not exist. */
export function parseIsoParts(iso: string): IsoParts | null {
  if (typeof iso !== 'string') return null;
  const match = ISO_PATTERN.exec(iso);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

/** Forms that are unambiguous enough to be rewritten to `YYYY-MM-DD`: `YYYY-M-D` and `YYYYMMDD`. */
const LOOSE_DATE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const COMPACT_DATE = /^(\d{4})(\d{2})(\d{2})$/;

/**
 * Rewrites a recognisable date text to `YYYY-MM-DD` ("2027-3-5", "2027/3/5", "20270305"); anything
 * else comes back unchanged. Only the shape is looked at, so "2027-13-45" becomes "2027-13-45" and
 * validation still decides whether it is a date. No `Date` object is involved.
 */
export function normalizeDateText(text: string): string {
  const trimmed = text.trim();
  const match = LOOSE_DATE.exec(trimmed) ?? COMPACT_DATE.exec(trimmed);
  if (!match) return text;
  return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
}

const pad = (n: number, width: number) => String(n).padStart(width, '0');

export function formatIsoParts({ y, m, d }: IsoParts): string {
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
}

/** Days since 1970-01-01 (proleptic Gregorian; Howard Hinnant's days_from_civil). */
export function toDayNumber({ y, m, d }: IsoParts): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function fromDayNumber(days: number): IsoParts {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return { y, m, d };
}

/** Whole calendar days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a: IsoParts, b: IsoParts): number {
  return toDayNumber(b) - toDayNumber(a);
}

export function addDays(parts: IsoParts, days: number): IsoParts {
  return fromDayNumber(toDayNumber(parts) + days);
}

/** Negative, zero or positive, like a sort comparator. */
export function compareParts(a: IsoParts, b: IsoParts): number {
  return a.y - b.y || a.m - b.m || a.d - b.d;
}

/** 0 = Sunday ... 6 = Saturday. 1970-01-01 was a Thursday. */
export function weekdayOf(parts: IsoParts): number {
  return (((toDayNumber(parts) + 4) % 7) + 7) % 7;
}

/** The device's local calendar date for `now` (the only place a time zone matters). */
export function todayParts(now: Date): IsoParts {
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

/**
 * Parses `YYYY-MM-DD` as a local calendar date (avoids UTC off-by-one).
 * Returns null for anything else: malformed or non-string input, and dates that do not exist
 * (e.g. `2027-02-31`, which `new Date` would silently roll over to March 3).
 */
export function parseIsoDate(iso: string): Date | null {
  const parts = parseIsoParts(iso);
  if (!parts) return null;
  const date = new Date(parts.y, parts.m - 1, parts.d);
  // Years 0..99 map to 1900..1999 in the Date constructor.
  date.setFullYear(parts.y);
  return date;
}

/**
 * Parses a trip's date range. Null when either date is unreadable or the end is before the start
 * (a one-day trip, start === end, is valid). Callers treat null as "don't trust these dates".
 */
export function parseDateRange(
  startIso: string,
  endIso: string,
): { start: Date; end: Date } | null {
  const start = parseIsoDate(startIso);
  const end = parseIsoDate(endIso);
  if (!start || !end || end < start) return null;
  return { start, end };
}

/**
 * The one definition of a trip's status, used by My Trips (cards, sections) and the trip's page:
 *
 * - `upcoming`: its first day is still ahead,
 * - `active`: today is one of its days, first and last day included (an in-progress trip),
 * - `past`: its last day is over.
 *
 * A trip whose dates cannot be trusted (see `parseDateRange`) counts as `upcoming` so it stays
 * visible instead of silently moving to the archive. Compared as calendar days (integers), so
 * daylight saving cannot shift a boundary. The status is derived, never stored.
 *
 * `now` is required: callers must read the clock themselves, after hydration, so the static web
 * export never bakes a build-time classification into its HTML.
 */
export function getTripStatus(startDate: string, endDate: string, now: Date): TripStatus {
  const start = parseIsoParts(startDate);
  const end = parseIsoParts(endDate);
  if (!start || !end || compareParts(end, start) < 0) return 'upcoming';
  const today = todayParts(now);
  if (compareParts(end, today) < 0) return 'past';
  return compareParts(start, today) <= 0 ? 'active' : 'upcoming';
}

/**
 * Length of a trip, counting both the first and the last day: 12 Mar to 18 Mar is 7 days and 6
 * nights, a one-day trip is 1 day and 0 nights. Plain calendar arithmetic on day numbers, so a
 * daylight saving change or the device time zone cannot add or remove a day. Null when either
 * date is unreadable or the end is before the start.
 */
export function tripDuration(
  startIso: string,
  endIso: string,
): { days: number; nights: number } | null {
  const start = parseIsoParts(startIso);
  const end = parseIsoParts(endIso);
  if (!start || !end || compareParts(end, start) < 0) return null;
  const nights = daysBetween(start, end);
  return { days: nights + 1, nights };
}

/** Whether the trip is in progress today: `getTripStatus` says `active`. */
export function isTripActive(startDate: string, endDate: string, now: Date): boolean {
  return getTripStatus(startDate, endDate, now) === 'active';
}
