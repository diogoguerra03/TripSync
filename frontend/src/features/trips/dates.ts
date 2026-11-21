import type { TripStatus } from './types';

/**
 * Parses `YYYY-MM-DD` as a local calendar date (avoids UTC off-by-one).
 * Returns null for anything else: malformed or non-string input, and dates that do not exist
 * (e.g. `2027-02-31`, which `new Date` would silently roll over to March 3).
 */
export function parseIsoDate(iso: string): Date | null {
  if (typeof iso !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  const exists =
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  return exists ? date : null;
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
 * A trip is upcoming until its last day is over, then past. A trip whose dates cannot be trusted
 * (see `parseDateRange`) counts as upcoming so it stays visible instead of silently moving to the
 * archive.
 *
 * `now` is required: callers must read the clock themselves, after hydration, so the static web
 * export never bakes a build-time classification into its HTML.
 */
export function getTripStatus(startDate: string, endDate: string, now: Date): TripStatus {
  const range = parseDateRange(startDate, endDate);
  if (!range) return 'upcoming';
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return range.end < today ? 'past' : 'upcoming';
}
