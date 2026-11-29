import { ApiError, apiFetch } from './client';
import { parseCover, type TripCoverDto } from './coverData';
import { withDeadline } from './deadline';

/** A trip as the backend returns it. Dates are `yyyy-MM-dd`; timestamps are UTC instants. */
export type TripDto = {
  id: string;
  name: string;
  destinationCity: string;
  destinationCountry: string;
  startDate: string;
  endDate: string;
  description: string | null;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  /** The caller's role in this trip. Older answers may lack it: `ownerId` is the fallback. */
  role?: 'OWNER' | 'MEMBER';
  /** Members including the owner. */
  memberCount?: number;
  /** The cover photograph; null without one, absent in older answers. */
  cover?: TripCoverDto | null;
  /**
   * Set by `asTrip`, never read from the server: a cover is saved but cannot be trusted. `cover` is
   * then null, so nothing of it can be shown; the owner can still remove or replace it.
   */
  coverUnreadable?: boolean;
};

/** Body of POST /trips. The owner is always the token's user; there is nothing to send for it. */
export type CreateTripInput = {
  name: string;
  destinationCity: string;
  destinationCountry: string;
  startDate: string;
  endDate: string;
  description?: string;
};

/**
 * Body of PATCH /trips/{id}: only the fields that change. `description: null` clears it; every
 * other field is required to be non-blank by the server, so none of them is ever null.
 */
export type UpdateTripInput = Partial<Omit<CreateTripInput, 'description'>> & {
  description?: string | null;
};

/** A 2xx answer that is not what was expected: the server may well have acted on the request. */
function unreadable(): ApiError {
  return new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
}

function isTripDto(value: unknown): value is TripDto {
  if (typeof value !== 'object' || value === null) return false;
  const t = value as Record<string, unknown>;
  return (
    typeof t.id === 'string' &&
    typeof t.name === 'string' &&
    typeof t.destinationCity === 'string' &&
    typeof t.destinationCountry === 'string' &&
    typeof t.startDate === 'string' &&
    typeof t.endDate === 'string'
  );
}

/** The trip of an answer. A cover that cannot be trusted is dropped, never the trip (see `parseCover`). */
export function asTrip(value: unknown): TripDto {
  if (!isTripDto(value)) throw unreadable();
  const { coverUnreadable: _ignored, ...trip } = value;
  // Absent in answers from an older backend: left absent.
  if (trip.cover === undefined) return trip;
  const cover = parseCover(trip.cover);
  return cover === null && trip.cover !== null
    ? { ...trip, cover, coverUnreadable: true }
    : { ...trip, cover };
}

/** GET /trips: the signed-in user's trips (the server orders them by start date, max 200). */
export async function listTrips(signal?: AbortSignal, expectUserId?: string): Promise<TripDto[]> {
  const body = await apiFetch<unknown>('/trips', { signal, expectUserId });
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) throw unreadable();
  return items.map(asTrip);
}

/** GET /trips/{id}. A trip that is missing and one owned by someone else both answer 404. */
export async function getTrip(
  id: string,
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<TripDto> {
  return asTrip(
    await apiFetch<unknown>(`/trips/${encodeURIComponent(id)}`, { signal, expectUserId }),
  );
}

/** Longest a create may take overall, from the call until it settles (see `withDeadline`). */
export const CREATE_TRIP_DEADLINE_MS = 20_000;
/** Same bound for PATCH and DELETE. */
export const UPDATE_TRIP_DEADLINE_MS = 20_000;
export const DELETE_TRIP_DEADLINE_MS = 20_000;

/**
 * POST /trips. Never retried here or by the caller: a lost response may still have created the
 * trip, and a second attempt would create a duplicate. The only retry in the stack is
 * `apiFetch`'s single re-send after a 401, which is safe because a 401 means the request was
 * rejected by authentication before any trip was created. Whether a failure leaves the outcome
 * unknown is decided by `isUncertainOutcome` (describeError.ts): network, timeout, 5xx and a 2xx
 * with an unreadable or unexpected body (`invalid_response`, whatever the status was).
 */
export async function createTrip(
  input: CreateTripInput,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = CREATE_TRIP_DEADLINE_MS,
): Promise<TripDto> {
  return asTrip(
    await withDeadline(
      (s) => apiFetch<unknown>('/trips', { method: 'POST', json: input, signal: s, expectUserId }),
      signal,
      deadlineMs,
    ),
  );
}

/**
 * PATCH /trips/{id} with only the changed fields; resolves with the whole updated trip. Idempotent
 * (the same values again change nothing), so the caller may offer "save again" after an uncertain
 * outcome, but it is never retried automatically. Bounded by `deadlineMs` like `createTrip`.
 */
export async function updateTrip(
  id: string,
  input: UpdateTripInput,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = UPDATE_TRIP_DEADLINE_MS,
): Promise<TripDto> {
  return asTrip(
    await withDeadline(
      (s) =>
        apiFetch<unknown>(`/trips/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          json: input,
          signal: s,
          expectUserId,
        }),
      signal,
      deadlineMs,
    ),
  );
}

/**
 * DELETE /trips/{id}: 204 with no body. Any 2xx counts as deleted (nothing is read from it).
 * Never retried automatically: a repeated DELETE of a deleted trip answers 404, which would be
 * indistinguishable from "it was never yours". Bounded by `deadlineMs` like `createTrip`.
 */
export async function deleteTrip(
  id: string,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = DELETE_TRIP_DEADLINE_MS,
): Promise<void> {
  await withDeadline(
    (s) =>
      apiFetch<unknown>(`/trips/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        signal: s,
        expectUserId,
      }),
    signal,
    deadlineMs,
  );
}
