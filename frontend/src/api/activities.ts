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

export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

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

function isActivity(value: unknown): value is ActivityDto {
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
    (ACTIVITY_STATUSES as readonly unknown[]).includes(a.status) &&
    typeof a.position === 'number' &&
    typeof a.version === 'number'
  );
}

function asActivity(value: unknown): ActivityDto {
  if (!isActivity(value)) throw unreadable();
  return value;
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
export type ReorderInput = { date: string | null; activityIds: string[] };

/** PUT: 204. A group that changed meanwhile answers 409 `itinerary_changed`. Never retried. */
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
