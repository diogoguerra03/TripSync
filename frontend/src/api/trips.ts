import { ApiError, apiFetch } from './client';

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

function asTrip(value: unknown): TripDto {
  if (!isTripDto(value)) throw unreadable();
  return value;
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

/**
 * Runs a request under an overall deadline. `apiFetch` bounds each fetch (15 s) but not reading
 * or refreshing the session, nor the 401 re-send, so without this a "saving" state could last far
 * longer, or forever. When the deadline runs out the in-flight request is aborted (and nothing is
 * sent if it had not started yet) and the call rejects with a `timeout` ApiError, an uncertain
 * outcome: the request may still have reached the server.
 */
async function withDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal | undefined,
  deadlineMs: number,
): Promise<T> {
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener('abort', onCallerAbort);
  if (signal?.aborted) controller.abort();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ApiError('timeout', 0, 'The server took too long to respond.'));
    }, deadlineMs);
  });
  const request = run(controller.signal);

  try {
    return await Promise.race([request, deadline]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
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
