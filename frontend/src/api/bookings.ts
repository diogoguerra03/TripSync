import { ApiError, apiFetch } from './client';
import { withDeadline } from './deadline';

/**
 * The server's limits and values (`BookingRequests`, `BookingCategory`, `BookingStatus`). The server
 * stays the authority on each of them.
 */
export const MAX_BOOKINGS = 200;
export const BOOKING_TITLE_MAX = 100;
export const BOOKING_PROVIDER_MAX = 100;
export const BOOKING_REF_MAX = 64;
export const BOOKING_PLACE_MAX = 100;
export const BOOKING_ADDRESS_MAX = 300;
export const BOOKING_URL_MAX = 500;
export const BOOKING_NOTES_MAX = 2000;

export const BOOKING_CATEGORIES = [
  'FLIGHT',
  'ACCOMMODATION',
  'TRAIN',
  'BUS',
  'CAR_RENTAL',
  'RESTAURANT',
  'ACTIVITY',
  'OTHER',
] as const;
export const BOOKING_STATUSES = ['PLANNED', 'BOOKED', 'CANCELLED'] as const;

export type BookingCategory = (typeof BOOKING_CATEGORIES)[number];
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Only these have an origin and a destination. */
export const ROUTE_CATEGORIES: readonly BookingCategory[] = [
  'FLIGHT',
  'TRAIN',
  'BUS',
  'CAR_RENTAL',
];

/** Names only: never money. */
export type LinkSummaryDto = { id: string; title: string };

export type BookingDto = {
  id: string;
  category: BookingCategory;
  status: BookingStatus;
  title: string;
  provider: string | null;
  confirmationRef: string | null;
  startDate: string | null;
  startTime: string | null;
  startTimeZone: string | null;
  endDate: string | null;
  endTime: string | null;
  endTimeZone: string | null;
  /** Only when both ends have date, time and zone. */
  durationMinutes: number | null;
  origin: string | null;
  destination: string | null;
  locationName: string | null;
  address: string | null;
  url: string | null;
  notes: string | null;
  activity: LinkSummaryDto | null;
  expense: LinkSummaryDto | null;
  /** The linked expense was deleted: `expense` is null and the link stays until it is removed. */
  expenseDeleted: boolean;
  version: number;
  /** What this account could do when it was read: the server checks again. */
  canDelete: boolean;
  createdAt: string;
  updatedAt: string;
};

export type NewBookingInput = {
  category: BookingCategory;
  title: string;
  status?: BookingStatus;
} & BookingOptionalFields;

type BookingOptionalFields = {
  provider?: string | null;
  confirmationRef?: string | null;
  startDate?: string | null;
  startTime?: string | null;
  startTimeZone?: string | null;
  endDate?: string | null;
  endTime?: string | null;
  endTimeZone?: string | null;
  origin?: string | null;
  destination?: string | null;
  locationName?: string | null;
  address?: string | null;
  url?: string | null;
  notes?: string | null;
  activityId?: string | null;
  expenseId?: string | null;
};

/** An absent key keeps the value; `null` clears a nullable one. Never null for the first three. */
export type BookingChanges = BookingOptionalFields & {
  category?: BookingCategory;
  title?: string;
  status?: BookingStatus;
};

/** Each write is bounded overall, like the other writes (see `withDeadline`). */
export const BOOKING_WRITE_DEADLINE_MS = 20_000;

function unreadable(): ApiError {
  return new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

const textOrNull = (value: unknown) => value === null || typeof value === 'string';

function asLink(value: unknown): LinkSummaryDto | null {
  if (value === null || value === undefined) return null;
  const link = record(value);
  if (!link || typeof link.id !== 'string' || typeof link.title !== 'string') throw unreadable();
  return { id: link.id, title: link.title };
}

const TEXT_FIELDS = [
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
] as const;

/** Reads one booking; anything that is not the documented shape is an unreadable answer. */
export function asBooking(value: unknown): BookingDto {
  const b = record(value);
  if (
    !b ||
    typeof b.id !== 'string' ||
    typeof b.title !== 'string' ||
    !(BOOKING_CATEGORIES as readonly unknown[]).includes(b.category) ||
    !(BOOKING_STATUSES as readonly unknown[]).includes(b.status) ||
    typeof b.version !== 'number' ||
    typeof b.canDelete !== 'boolean' ||
    typeof b.expenseDeleted !== 'boolean' ||
    TEXT_FIELDS.some((field) => b[field] !== undefined && !textOrNull(b[field])) ||
    (b.durationMinutes !== undefined &&
      b.durationMinutes !== null &&
      typeof b.durationMinutes !== 'number')
  ) {
    throw unreadable();
  }
  const text = (field: (typeof TEXT_FIELDS)[number]) => (b[field] as string | null) ?? null;
  return {
    id: b.id,
    category: b.category as BookingCategory,
    status: b.status as BookingStatus,
    title: b.title,
    provider: text('provider'),
    confirmationRef: text('confirmationRef'),
    startDate: text('startDate'),
    startTime: text('startTime'),
    startTimeZone: text('startTimeZone'),
    endDate: text('endDate'),
    endTime: text('endTime'),
    endTimeZone: text('endTimeZone'),
    durationMinutes: (b.durationMinutes as number | null | undefined) ?? null,
    origin: text('origin'),
    destination: text('destination'),
    locationName: text('locationName'),
    address: text('address'),
    url: text('url'),
    notes: text('notes'),
    activity: asLink(b.activity),
    expense: asLink(b.expense),
    expenseDeleted: b.expenseDeleted,
    version: b.version,
    canDelete: b.canDelete,
    createdAt: typeof b.createdAt === 'string' ? b.createdAt : '',
    updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt : '',
  };
}

const base = (tripId: string) => `/trips/${encodeURIComponent(tripId)}/bookings`;
const one = (tripId: string, bookingId: string) =>
  `${base(tripId)}/${encodeURIComponent(bookingId)}`;

/** GET: every booking of the trip, ordered by the server, from one snapshot. */
export async function listBookings(
  tripId: string,
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<BookingDto[]> {
  const body = await apiFetch<unknown>(base(tripId), { signal, expectUserId });
  const items = record(body)?.items;
  if (!Array.isArray(items)) throw unreadable();
  return items.map(asBooking);
}

/** One write, once: it is never retried. */
function write(
  path: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  expectUserId: string,
  json?: unknown,
): Promise<unknown> {
  return withDeadline(
    (signal) => apiFetch<unknown>(path, { method, json, signal, expectUserId }),
    undefined,
    BOOKING_WRITE_DEADLINE_MS,
  );
}

/** POST. No idempotency key: a repeated uncertain create can duplicate. */
export async function createBooking(tripId: string, input: NewBookingInput, user: string) {
  return asBooking(await write(base(tripId), 'POST', user, input));
}

/**
 * PATCH with the version the change is based on and only the fields to change. A stale `version`
 * answers 409 `booking_changed` carrying `current`.
 */
export async function updateBooking(
  tripId: string,
  bookingId: string,
  input: BookingChanges & { version: number },
  user: string,
) {
  return asBooking(await write(one(tripId, bookingId), 'PATCH', user, input));
}

/** DELETE: 204. Owner or creator only (403 otherwise). */
export async function deleteBooking(tripId: string, bookingId: string, user: string) {
  await write(one(tripId, bookingId), 'DELETE', user);
}
