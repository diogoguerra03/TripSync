import { parseDateRange } from './dates';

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

export function formatParticipants(count: number): string {
  return `${count} ${count === 1 ? 'traveler' : 'travelers'}`;
}
