import {
  BOOKING_ADDRESS_MAX,
  BOOKING_NOTES_MAX,
  BOOKING_PLACE_MAX,
  BOOKING_PROVIDER_MAX,
  BOOKING_REF_MAX,
  BOOKING_TITLE_MAX,
  BOOKING_URL_MAX,
  ROUTE_CATEGORIES,
  type BookingCategory,
  type BookingChanges,
  type BookingDto,
  type BookingStatus,
  type NewBookingInput,
} from '@/api/bookings';
import type { FieldError } from '@/api/client';
import { normalizeTimeText } from '@/features/itinerary/validation';
import {
  addDays,
  compareParts,
  daysBetween,
  parseIsoParts,
  type IsoParts,
} from '@/features/trips/dates';
import { formatShortDate } from '@/features/trips/format';
import {
  codePointLength,
  isAllowedLine,
  isAllowedMultiline,
  NOT_ALLOWED_MESSAGE,
  normalizeDescription,
  normalizeLine,
} from '@/features/trips/validation';

import { zonedInstant } from './zonedTime';

/** Whether the category has an origin and a destination. */
export const hasRoute = (category: BookingCategory) => ROUTE_CATEGORIES.includes(category);

/** The form's text, one string per field. The keys are the request's property names. */
export type BookingValues = {
  category: BookingCategory;
  status: BookingStatus;
  title: string;
  provider: string;
  confirmationRef: string;
  startDate: string;
  startTime: string;
  startTimeZone: string;
  endDate: string;
  endTime: string;
  endTimeZone: string;
  origin: string;
  destination: string;
  locationName: string;
  address: string;
  url: string;
  notes: string;
  /** The id of the linked activity, or '' for none. */
  activityId: string;
  /** The id of the linked expense, '' for none, or `DELETED_LINK` while the expense is deleted. */
  expenseId: string;
};
export type BookingField = keyof BookingValues;
export type BookingErrors = Partial<Record<BookingField, string>>;

/** The expense this booking points to was deleted: the link stays until it is removed. */
export const DELETED_LINK = 'deleted-expense';

export const emptyValues = (): BookingValues => ({
  category: 'FLIGHT',
  status: 'PLANNED',
  title: '',
  provider: '',
  confirmationRef: '',
  startDate: '',
  startTime: '',
  startTimeZone: '',
  endDate: '',
  endTime: '',
  endTimeZone: '',
  origin: '',
  destination: '',
  locationName: '',
  address: '',
  url: '',
  notes: '',
  activityId: '',
  expenseId: '',
});

export const valuesOf = (b: BookingDto): BookingValues => ({
  category: b.category,
  status: b.status,
  title: b.title,
  provider: b.provider ?? '',
  confirmationRef: b.confirmationRef ?? '',
  startDate: b.startDate ?? '',
  startTime: b.startTime ?? '',
  startTimeZone: b.startTimeZone ?? '',
  endDate: b.endDate ?? '',
  endTime: b.endTime ?? '',
  endTimeZone: b.endTimeZone ?? '',
  origin: b.origin ?? '',
  destination: b.destination ?? '',
  locationName: b.locationName ?? '',
  address: b.address ?? '',
  url: b.url ?? '',
  notes: b.notes ?? '',
  activityId: b.activity?.id ?? '',
  expenseId: b.expenseDeleted ? DELETED_LINK : (b.expense?.id ?? ''),
});

export const FIELD_LABEL: Record<BookingField, string> = {
  category: 'Category',
  status: 'Status',
  title: 'Title',
  provider: 'Provider',
  confirmationRef: 'Confirmation reference',
  startDate: 'Start date',
  startTime: 'Start time',
  startTimeZone: 'Start time zone',
  endDate: 'End date',
  endTime: 'End time',
  endTimeZone: 'End time zone',
  origin: 'Origin',
  destination: 'Destination',
  locationName: 'Location name',
  address: 'Address',
  url: 'Link',
  notes: 'Notes',
  activityId: 'Activity',
  expenseId: 'Expense',
};

/** The values as they would be sent: normalised text, tidied times. */
export function normalizeValues(v: BookingValues): BookingValues {
  const line = (text: string) => normalizeLine(text);
  return {
    ...v,
    title: line(v.title),
    provider: line(v.provider),
    confirmationRef: line(v.confirmationRef),
    startDate: v.startDate.trim(),
    startTime: normalizeTimeText(v.startTime),
    startTimeZone: v.startTimeZone.trim(),
    endDate: v.endDate.trim(),
    endTime: normalizeTimeText(v.endTime),
    endTimeZone: v.endTimeZone.trim(),
    origin: line(v.origin),
    destination: line(v.destination),
    locationName: line(v.locationName),
    address: line(v.address),
    url: v.url.trim(),
    notes: normalizeDescription(v.notes),
  };
}

// ---- dates, times, zones

export const MIN_DATE_TEXT = '1900-01-01';
export const MAX_DATE_TEXT = '2200-12-31';
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function dateProblem(text: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return 'Use the format YYYY-MM-DD.';
  if (!parseIsoParts(text)) return 'That date does not exist.';
  if (text < MIN_DATE_TEXT || text > MAX_DATE_TEXT) return 'Use a year between 1900 and 2200.';
  return null;
}

export const timeProblem = (text: string) => (TIME.test(text) ? null : 'Use the format HH:mm.');

const ZONE_HELP = 'Use an IANA zone such as Europe/Lisbon, or UTC. No offsets or abbreviations.';
const ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)+$/;

/**
 * Whether the text is a zone the server accepts: `UTC` or `Area/Location`, never `Etc/` or an
 * offset. Where the device knows its zones (`Intl`), a name it does not know is refused too; the
 * server decides in the end. A zone is never guessed from a place.
 */
export function zoneProblem(zone: string): string | null {
  if (zone === 'UTC') return null;
  if (zone.length > 64 || !ZONE_SHAPE.test(zone) || /^(Etc|SystemV)\//.test(zone)) {
    return ZONE_HELP;
  }
  try {
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions()
      .timeZone;
    // The match on the server is exact, case included.
    if (resolved.toLowerCase() === zone.toLowerCase() && resolved !== zone) {
      return `Did you mean ${resolved}? Zone names are case sensitive.`;
    }
  } catch (error) {
    if (error instanceof RangeError) return 'That time zone is not known. ' + ZONE_HELP;
    // No `Intl` support to check with: the server will.
  }
  return null;
}

// ---- the link

const LABEL = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const URL_PARTS = /^https:\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i;
const URI_CHARS = /^[A-Za-z0-9\-._~:/?#@!$&'()*+,;=]*$/;

/**
 * The link as the server would store it (https, lower-case host), or null when the server would
 * refuse it: printable ASCII only, at most 500 characters, no credentials, a host of at least two
 * DNS labels (no IP, no `localhost`), a port from 1 to 65535. Never fetched.
 */
export function normalizeUrl(raw: string): string | null {
  const text = raw.trim();
  if (text.length === 0 || text.length > BOOKING_URL_MAX) return null;
  if (!/^[\x21-\x7e]+$/.test(text)) return null;
  const parts = URL_PARTS.exec(text);
  if (!parts) return null;
  const [, authority, path, query = '', fragment = ''] = parts;
  if (authority.includes('@') || authority.startsWith('[')) return null;
  const colon = authority.lastIndexOf(':');
  const host = colon < 0 ? authority : authority.slice(0, colon);
  const port = colon < 0 ? '' : authority.slice(colon + 1);
  if (port !== '' && (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
    return null;
  }
  if (host.length === 0 || host.length > 253 || host.endsWith('.')) return null;
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return null;
  const last = labels[labels.length - 1];
  if (/^\d+$/.test(last) || last.toLowerCase() === 'localhost') return null;
  // What follows the host: legal characters and complete percent escapes only.
  const rest = (path + query + fragment.slice(1)).replaceAll(/%[0-9A-Fa-f]{2}/g, '');
  if (rest.includes('%') || !URI_CHARS.test(rest) || fragment.slice(1).includes('#')) return null;
  const result = `https://${host.toLowerCase()}${port ? `:${port}` : ''}${path}${query}${fragment}`;
  return result.length > BOOKING_URL_MAX ? null : result;
}

/** The address to open: only a link that passes the same check again. */
export const openableUrl = (url: string | null): string | null =>
  url === null ? null : normalizeUrl(url);

/** The host of a link that may be opened, to show instead of the whole address. */
export function urlHost(url: string | null): string | null {
  const safe = openableUrl(url);
  if (safe === null) return null;
  const authority = /^https:\/\/([^/?#]*)/.exec(safe)?.[1] ?? '';
  const colon = authority.lastIndexOf(':');
  return colon < 0 ? authority : authority.slice(0, colon);
}

// ---- validation

const CONTROL_MESSAGE = NOT_ALLOWED_MESSAGE;

function lineProblem(text: string, max: number): string | null {
  if (codePointLength(text) > max) return `Use at most ${max} characters.`;
  if (!isAllowedLine(text)) return CONTROL_MESSAGE;
  return null;
}

export function titleProblem(raw: string): string | null {
  const text = normalizeLine(raw);
  if (!text) return 'Enter a title.';
  return lineProblem(text, BOOKING_TITLE_MAX);
}

const OPTIONAL_LINES: [BookingField, number][] = [
  ['provider', BOOKING_PROVIDER_MAX],
  ['confirmationRef', BOOKING_REF_MAX],
  ['origin', BOOKING_PLACE_MAX],
  ['destination', BOOKING_PLACE_MAX],
  ['locationName', BOOKING_PLACE_MAX],
  ['address', BOOKING_ADDRESS_MAX],
];

export const ROUTE_NOT_USED =
  'Only flights, trains, buses and car rentals have this. Clear it to save.';

export const END_BEFORE_START = 'The end cannot be before the start.';
const NONEXISTENT_TIME =
  'That time does not exist in this time zone (the clocks go forward). Choose a time just before or after.';
const AMBIGUOUS_TIME =
  'That time happens twice in this time zone (the clocks go back). Choose a time just before or after.';

/**
 * Everything the server checks that can be checked here. It stays the authority: this only spares a
 * round trip, and where it cannot be sure it says nothing.
 *
 * `saved`: the booking as the server accepted it. What depends on the device's time zone data is
 * left to the server for what has not changed: an unchanged zone, a skipped or repeated time on an
 * unchanged end, and the order while neither end has changed.
 */
export function validateValues(raw: BookingValues, saved?: BookingValues): BookingErrors {
  const v = normalizeValues(raw);
  const was = saved ? normalizeValues(saved) : null;
  const unchanged = (side: 'start' | 'end') =>
    was !== null &&
    ([`${side}Date`, `${side}Time`, `${side}TimeZone`] as const).every((f) => was[f] === v[f]);
  const zones = !(unchanged('start') && unchanged('end'));
  const errors: BookingErrors = {};
  const title = titleProblem(v.title);
  if (title) errors.title = title;
  for (const [field, max] of OPTIONAL_LINES) {
    const text = v[field];
    if (text) {
      const problem = lineProblem(text, max);
      if (problem) errors[field] = problem;
    }
  }
  if (v.notes) {
    if (codePointLength(v.notes) > BOOKING_NOTES_MAX) {
      errors.notes = `Use at most ${BOOKING_NOTES_MAX} characters.`;
    } else if (!isAllowedMultiline(v.notes)) errors.notes = CONTROL_MESSAGE;
  }
  if (v.url && normalizeUrl(v.url) === null) {
    errors.url =
      'Use a full https:// link of at most 500 characters, such as https://example.com/booking.';
  }
  if (!hasRoute(v.category)) {
    if (v.origin) errors.origin = ROUTE_NOT_USED;
    if (v.destination) errors.destination = ROUTE_NOT_USED;
  }

  for (const side of ['start', 'end'] as const) {
    const dateKey = `${side}Date` as const;
    const timeKey = `${side}Time` as const;
    const zoneKey = `${side}TimeZone` as const;
    const date = v[dateKey];
    const time = v[timeKey];
    const zone = v[zoneKey];
    if (date) {
      const problem = dateProblem(date);
      if (problem) errors[dateKey] = problem;
    }
    if (time) {
      const problem = timeProblem(time);
      if (problem) errors[timeKey] = problem;
      else if (!date) errors[timeKey] = 'A time needs a date.';
    }
    if (zone) {
      const problem = was?.[zoneKey] === zone ? null : zoneProblem(zone);
      if (problem) errors[zoneKey] = problem;
      else if (!time) errors[zoneKey] = 'A time zone needs a time.';
    }
  }
  if (v.endDate && !v.startDate && !errors.endDate) errors.endDate = 'An end needs a start date.';

  const zoned = (side: 'start' | 'end') =>
    Boolean(v[`${side}Date`] && v[`${side}Time`] && v[`${side}TimeZone`]);
  const instants: Partial<Record<'start' | 'end', number>> = {};
  for (const side of ['start', 'end'] as const) {
    const sound = !errors[`${side}Date`] && !errors[`${side}Time`] && !errors[`${side}TimeZone`];
    if (!zones || !sound || !zoned(side)) continue;
    const found = zonedInstant(v[`${side}Date`], v[`${side}Time`], v[`${side}TimeZone`]);
    if (found?.kind === 'instant') instants[side] = found.at;
    else if (found && !unchanged(side)) {
      errors[`${side}Time`] = found.kind === 'gap' ? NONEXISTENT_TIME : AMBIGUOUS_TIME;
    }
  }

  if (!errors.startDate && !errors.endDate && v.startDate && v.endDate) {
    if (zoned('start') && zoned('end')) {
      // Two instants: an arrival may read earlier than the departure across zones.
      const { start, end } = instants;
      if (start !== undefined && end !== undefined && end < start) {
        errors.endDate = END_BEFORE_START;
      }
    } else {
      const local =
        v.startTime &&
        v.endTime &&
        !v.startTimeZone &&
        !v.endTimeZone &&
        !errors.startTime &&
        !errors.endTime;
      const start = local ? `${v.startDate}T${v.startTime}` : v.startDate;
      const end = local ? `${v.endDate}T${v.endTime}` : v.endDate;
      if (end < start) errors.endDate = END_BEFORE_START;
    }
  }
  return errors;
}

/**
 * The chronology problems to show while the form is being filled in: the order of the two ends, and
 * a time the clocks skip or repeat. Nothing while any date, time or zone is still half typed.
 */
export function liveScheduleErrors(v: BookingValues, saved?: BookingValues): BookingErrors {
  for (const side of ['start', 'end'] as const) {
    const date = v[`${side}Date`];
    const time = v[`${side}Time`];
    const zone = v[`${side}TimeZone`].trim();
    if (date && dateProblem(date)) return {};
    if (time && timeProblem(time)) return {};
    if (zone && zone !== saved?.[`${side}TimeZone`].trim() && zoneProblem(zone)) return {};
  }
  const all = validateValues(v, saved);
  const live: BookingErrors = {};
  for (const field of ['startTime', 'endTime'] as const) {
    if (all[field] === NONEXISTENT_TIME || all[field] === AMBIGUOUS_TIME) live[field] = all[field];
  }
  if (all.endDate === END_BEFORE_START) live.endDate = END_BEFORE_START;
  return live;
}

// ---- the calendars

export type TripRange = { start: IsoParts; end: IsoParts };

/** The trip's days, or null while they are unknown or cannot be trusted. */
export function tripRange(
  trip: { startDate: string; endDate: string } | undefined,
): TripRange | null {
  const start = trip ? parseIsoParts(trip.startDate) : null;
  const end = trip ? parseIsoParts(trip.endDate) : null;
  return start && end && compareParts(start, end) <= 0 ? { start, end } : null;
}

/** A complete date that is not one of the trip's days. Allowed: only said. */
export function isOutsideTrip(text: string, range: TripRange | null): boolean {
  const date = parseIsoParts(text.trim());
  if (!date || !range) return false;
  return compareParts(date, range.start) < 0 || compareParts(date, range.end) > 0;
}

/** Both ends have a time and a zone: the server then orders instants, not the dates as they read. */
export const endsAreInstants = (v: BookingValues) =>
  [v.startTime, v.startTimeZone, v.endTime, v.endTimeZone].every((text) => text.trim() !== '');

/**
 * The first day the end calendar offers: the start's. Between instants in two zones the arrival may
 * read earlier than the departure (across the date line), by two days at the very most.
 */
export function earliestEnd(v: BookingValues): IsoParts | null {
  const start = parseIsoParts(v.startDate.trim());
  if (!start) return null;
  const twoZones = endsAreInstants(v) && v.startTimeZone.trim() !== v.endTimeZone.trim();
  return twoZones ? addDays(start, -2) : start;
}

// ---- requests

const NULLABLE: Exclude<
  BookingField,
  'category' | 'status' | 'title' | 'activityId' | 'expenseId'
>[] = [
  'provider',
  'confirmationRef',
  'startDate',
  'startTime',
  'startTimeZone',
  'endDate',
  'endTime',
  'endTimeZone',
  'origin',
  'destination',
  'locationName',
  'address',
  'url',
  'notes',
];

/** A new booking: only what was filled in, and the route only where the category has one. */
export function buildCreate(raw: BookingValues): NewBookingInput {
  const v = normalizeValues(raw);
  const input: NewBookingInput = { category: v.category, title: v.title, status: v.status };
  for (const field of NULLABLE) {
    if ((field === 'origin' || field === 'destination') && !hasRoute(v.category)) continue;
    if (v[field]) input[field] = v[field];
  }
  if (v.activityId) input.activityId = v.activityId;
  if (v.expenseId && v.expenseId !== DELETED_LINK) input.expenseId = v.expenseId;
  return input;
}

/**
 * What differs from the booking the form is based on, and nothing else: an empty optional field
 * that had a value is an explicit null; title, category and status are never null.
 */
export function buildChanges(base: BookingValues, raw: BookingValues): BookingChanges {
  const v = normalizeValues(raw);
  const was = normalizeValues(base);
  const changes: BookingChanges = {};
  if (v.category !== was.category) changes.category = v.category;
  if (v.status !== was.status) changes.status = v.status;
  if (v.title !== was.title) changes.title = v.title;
  for (const field of NULLABLE) {
    if (v[field] !== was[field]) changes[field] = v[field] === '' ? null : v[field];
  }
  if (v.activityId !== was.activityId) changes.activityId = v.activityId || null;
  if (v.expenseId !== was.expenseId) {
    changes.expenseId = v.expenseId === '' || v.expenseId === DELETED_LINK ? null : v.expenseId;
  }
  return changes;
}

export const hasChanges = (changes: BookingChanges) => Object.keys(changes).length > 0;

/**
 * Someone else changed the booking while it was open: a field left alone follows them, a field
 * that was typed or chosen here stays. `typed` says that something here differs from theirs.
 */
export function rebase(
  base: BookingValues,
  values: BookingValues,
  current: BookingValues,
): { values: BookingValues; typed: boolean } {
  const merged = { ...current } as Record<BookingField, string>;
  let typed = false;
  for (const key of Object.keys(current) as BookingField[]) {
    if (values[key] !== base[key]) {
      merged[key] = values[key];
      if (values[key] !== current[key]) typed = true;
    }
  }
  return { values: merged as BookingValues, typed };
}

// ---- what the server says about a field

const BY_CODE: Record<string, string> = {
  required: 'This is required.',
  must_not_be_null: 'This cannot be empty.',
  not_a_string: 'This is not valid.',
  too_long: 'This is too long.',
  invalid_text: NOT_ALLOWED_MESSAGE,
  invalid_url:
    'Use a full https:// link of at most 500 characters, such as https://example.com/booking.',
  invalid_value: 'This is not a known value.',
  invalid_date: 'Use a date from 1900 to 2200, as YYYY-MM-DD.',
  invalid_time: 'Use the format HH:mm.',
  invalid_time_zone: ZONE_HELP,
  invalid_id: 'That link is not valid.',
  time_requires_date: 'A time needs a date.',
  time_zone_requires_time: 'A time zone needs a time.',
  end_requires_start: 'An end needs a start date.',
  end_before_start: END_BEFORE_START,
  nonexistent_local_time: NONEXISTENT_TIME,
  ambiguous_local_time: AMBIGUOUS_TIME,
  not_allowed_for_category: ROUTE_NOT_USED,
  activity_not_found: 'That activity is no longer on this trip. Choose another or remove the link.',
  expense_not_found: 'That expense is no longer on this trip. Choose another or remove the link.',
  expense_deleted: 'That expense was deleted. Choose another or remove the link.',
};

/** Codes that say a linked record is gone: the lists the picker offers are old. */
export const LINK_GONE_CODES = new Set([
  'activity_not_found',
  'expense_not_found',
  'expense_deleted',
]);

const FIELDS = new Set<string>(Object.keys(FIELD_LABEL));

/**
 * The server's 422 as messages on the fields that are shown, and one general message for the rest.
 * It never carries a value, and none is looked up here.
 */
export function mapServerErrors(
  fieldErrors: FieldError[],
  shown: (field: BookingField) => boolean = () => true,
): { fields: BookingErrors; general: string | null } {
  const fields: BookingErrors = {};
  const other: string[] = [];
  for (const { field, code } of fieldErrors) {
    const message = (code && BY_CODE[code]) || 'This was not accepted.';
    if (FIELDS.has(field) && shown(field as BookingField)) {
      fields[field as BookingField] ??= message;
    } else {
      const name = FIELDS.has(field) ? FIELD_LABEL[field as BookingField] : 'The booking';
      other.push(`${name}: ${message}`);
    }
  }
  return { fields, general: other.length ? other.join(' ') : null };
}

// ---- showing bookings

/** Whole nights between two dates, only when both exist and the end is later. */
export function nightsBetween(startDate: string | null, endDate: string | null): number | null {
  if (!startDate || !endDate) return null;
  const a = parseIsoParts(startDate);
  const b = parseIsoParts(endDate);
  if (!a || !b) return null;
  const nights = daysBetween(a, b);
  return nights > 0 ? nights : null;
}

export const nightsLabel = (nights: number) => `${nights} ${nights === 1 ? 'night' : 'nights'}`;

/** The server's minutes, as words: "2 h 5 min". */
export function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** One end of a booking: "Fri 12 Mar 2027, 14:30 Europe/Lisbon", as much of it as exists. */
export function endpointLabel(
  date: string | null,
  time: string | null,
  zone: string | null,
): string | null {
  if (!date) return null;
  const day = formatShortDate(date) ?? date;
  if (!time) return day;
  return `${day}, ${time}${zone ? ` ${zone}` : ''}`;
}

export type Group = { key: string | null; label: string; bookings: BookingDto[] };

/** By start date, earliest first, and the ones without a date last. The server's order is kept inside a day. */
export function groupBookings(bookings: BookingDto[]): Group[] {
  const byDate = new Map<string, BookingDto[]>();
  const undated: BookingDto[] = [];
  for (const booking of bookings) {
    if (booking.startDate === null) undated.push(booking);
    else byDate.set(booking.startDate, [...(byDate.get(booking.startDate) ?? []), booking]);
  }
  const groups: Group[] = [...byDate.keys()].sort().map((key) => ({
    key,
    label: formatShortDate(key) ?? key,
    bookings: byDate.get(key) as BookingDto[],
  }));
  if (undated.length > 0) groups.push({ key: null, label: 'No date', bookings: undated });
  return groups;
}

export type CategoryFilter = BookingCategory | 'ALL';
export type StatusFilter = BookingStatus | 'ALL';

export function filterBookings(
  bookings: BookingDto[],
  category: CategoryFilter,
  status: StatusFilter,
): BookingDto[] {
  return bookings.filter(
    (b) =>
      (category === 'ALL' || b.category === category) && (status === 'ALL' || b.status === status),
  );
}

/** How many bookings each category chip stands for, under the status that is chosen. */
export function categoryCounts(
  bookings: BookingDto[],
  status: StatusFilter,
): Record<CategoryFilter, number> {
  const counts = { ALL: 0 } as Record<CategoryFilter, number>;
  for (const b of bookings) {
    if (status !== 'ALL' && b.status !== status) continue;
    counts.ALL += 1;
    counts[b.category] = (counts[b.category] ?? 0) + 1;
  }
  return counts;
}

/** How many bookings each status stands for, under the category that is chosen. */
export function statusCounts(
  bookings: BookingDto[],
  category: CategoryFilter,
): Record<StatusFilter, number> {
  const counts = { ALL: 0 } as Record<StatusFilter, number>;
  for (const b of bookings) {
    if (category !== 'ALL' && b.category !== category) continue;
    counts.ALL += 1;
    counts[b.status] = (counts[b.status] ?? 0) + 1;
  }
  return counts;
}
