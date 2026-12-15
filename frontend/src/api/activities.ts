import { ApiError, apiFetch } from './client';
import { withDeadline } from './deadline';

export const ACTIVITY_CATEGORIES = [
  'TRANSPORT',
  'ACCOMMODATION',
  'FOOD_AND_DRINK',
  'SIGHTSEEING',
  'LEISURE',
  'SHOPPING',
  'NATURE',
  'NIGHTLIFE',
  'OTHER',
] as const;
export const ACTIVITY_STATUSES = ['PLANNED', 'COMPLETED', 'CANCELLED'] as const;
// A location's source is what the client that saved it claimed; WIKIDATA places (placeId is a QID) come from the
// candidate pipeline's destination snapshots. Neither says anything about the other's identifiers.
export const PLACE_SOURCES = ['GEOAPIFY', 'WIKIDATA'] as const;

export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

/**
 * The optional location of an activity. The server writes it whole or not at all. A PATCH that omits
 * `place` keeps it, except that changing the address (or removing the last of name and address)
 * clears it. `source` and the two texts are what the client that set it claimed.
 *
 * Deploy the backend first: one without this field ignores it silently, which the form detects from
 * the answer and says.
 */
export type PlaceDto = {
  latitude: number;
  longitude: number;
  source: (typeof PLACE_SOURCES)[number];
  placeId: string | null;
  attribution: string | null;
};

/**
 * An activity as the backend returns it. `date` (`yyyy-MM-dd`) and the times (`HH:mm`) are the
 * destination's wall clock: they are never converted between time zones. `date: null` is
 * "unscheduled"; an `endTime` earlier than `startTime` ends the following day.
 */
export type ActivityDto = {
  id: string;
  tripId: string;
  title: string;
  description: string | null;
  category: ActivityCategory;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
  locationName: string | null;
  address: string | null;
  /** `null` also for an answer without the property (a server from before locations). */
  place: PlaceDto | null;
  status: ActivityStatus;
  position: number;
  version: number;
  createdBy: { userId: string; displayName: string | null };
  createdAt: string;
  updatedAt: string;
};

/** Body of POST. Absent category and status take the server's defaults (OTHER, PLANNED). */
export type CreateActivityInput = {
  title: string;
  description?: string;
  category?: ActivityCategory;
  date?: string;
  startTime?: string;
  endTime?: string;
  locationName?: string;
  address?: string;
  place?: PlaceDto;
};

/** The fields a PATCH may change: an absent key keeps the value, an explicit `null` clears it. */
export type ActivityChanges = {
  title?: string;
  description?: string | null;
  category?: ActivityCategory;
  date?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  locationName?: string | null;
  address?: string | null;
  /** The whole location, or `null` to remove it. Never part of one. */
  place?: PlaceDto | null;
  status?: ActivityStatus;
};

/** Body of PATCH: the version the change is based on, plus at least one change. */
export type UpdateActivityInput = ActivityChanges & { version: number };

/** Each write is bounded overall, like the trip writes (see `withDeadline`). */
export const ACTIVITY_WRITE_DEADLINE_MS = 20_000;

function unreadable(): ApiError {
  return new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
}

const textOrNull = (value: unknown) => value === null || typeof value === 'string';

const isDegrees = (value: unknown, limit: number) =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

export function isPlace(value: unknown): value is PlaceDto {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  return (
    isDegrees(p.latitude, 90) &&
    isDegrees(p.longitude, 180) &&
    (PLACE_SOURCES as readonly unknown[]).includes(p.source) &&
    textOrNull(p.placeId) &&
    textOrNull(p.attribution)
  );
}

function isActivity(value: unknown): value is Omit<ActivityDto, 'place'> & {
  place?: PlaceDto | null;
} {
  if (typeof value !== 'object' || value === null) return false;
  const a = value as Record<string, unknown>;
  return (
    typeof a.id === 'string' &&
    typeof a.tripId === 'string' &&
    typeof a.title === 'string' &&
    textOrNull(a.description) &&
    (ACTIVITY_CATEGORIES as readonly unknown[]).includes(a.category) &&
    textOrNull(a.date) &&
    textOrNull(a.startTime) &&
    textOrNull(a.endTime) &&
    textOrNull(a.locationName) &&
    textOrNull(a.address) &&
    (a.place === undefined || a.place === null || isPlace(a.place)) &&
    (ACTIVITY_STATUSES as readonly unknown[]).includes(a.status) &&
    typeof a.position === 'number' &&
    typeof a.version === 'number'
  );
}

function asActivity(value: unknown): ActivityDto {
  if (!isActivity(value)) throw unreadable();
  return { ...value, place: value.place ?? null };
}

const base = (tripId: string) => `/trips/${encodeURIComponent(tripId)}/activities`;
const one = (tripId: string, id: string) => `${base(tripId)}/${encodeURIComponent(id)}`;

/** GET: the whole itinerary of the trip (no pagination). */
export async function listActivities(
  tripId: string,
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<ActivityDto[]> {
  const body = await apiFetch<unknown>(base(tripId), { signal, expectUserId });
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) throw unreadable();
  return items.map(asActivity);
}

/** POST. There is no idempotency key, so it is never retried. */
export async function createActivity(
  tripId: string,
  input: CreateActivityInput,
  expectUserId: string,
): Promise<ActivityDto> {
  return asActivity(
    await withDeadline(
      (signal) =>
        apiFetch<unknown>(base(tripId), { method: 'POST', json: input, signal, expectUserId }),
      undefined,
      ACTIVITY_WRITE_DEADLINE_MS,
    ),
  );
}

/** PATCH. A stale `version` answers 409 `activity_changed`. Never retried. */
export async function updateActivity(
  tripId: string,
  activityId: string,
  input: UpdateActivityInput,
  expectUserId: string,
): Promise<ActivityDto> {
  return asActivity(
    await withDeadline(
      (signal) =>
        apiFetch<unknown>(one(tripId, activityId), {
          method: 'PATCH',
          json: input,
          signal,
          expectUserId,
        }),
      undefined,
      ACTIVITY_WRITE_DEADLINE_MS,
    ),
  );
}

/**
 * The order of the activities without a time of one day (`date: null`: the unscheduled ones). The
 * ids must be all of that group.
 */
export type ReorderInput = {
  date: string | null;
  activityIds: string[];
  /**
   * The order of the group as the caller saw it. When it is not the server's any more nothing is
   * written (409 `itinerary_changed`), so that two members never silently overwrite each other.
   */
  expectedActivityIds?: string[];
};

/** PUT: 204. A group (or, with `expectedActivityIds`, an order) that changed meanwhile answers 409 `itinerary_changed`. Never retried. */
export async function reorderActivities(
  tripId: string,
  input: ReorderInput,
  expectUserId: string,
): Promise<void> {
  await withDeadline(
    (signal) =>
      apiFetch<unknown>(`${base(tripId)}/order`, {
        method: 'PUT',
        json: input,
        signal,
        expectUserId,
      }),
    undefined,
    ACTIVITY_WRITE_DEADLINE_MS,
  );
}

/** DELETE: 204, no body, no version. Never retried. */
export async function deleteActivity(
  tripId: string,
  activityId: string,
  expectUserId: string,
): Promise<void> {
  await withDeadline(
    (signal) =>
      apiFetch<unknown>(one(tripId, activityId), { method: 'DELETE', signal, expectUserId }),
    undefined,
    ACTIVITY_WRITE_DEADLINE_MS,
  );
}
