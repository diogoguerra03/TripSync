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
export async function getTrip(id: string, signal?: AbortSignal): Promise<TripDto> {
  return asTrip(await apiFetch<unknown>(`/trips/${encodeURIComponent(id)}`, { signal }));
}

/**
 * Longest a create may take overall, from the call until it settles. `apiFetch` bounds each fetch
 * (15 s) but not reading or refreshing the session, nor the 401 re-send, so without this the
 * "saving" state of the New trip form could last far longer, or forever.
 */
export const CREATE_TRIP_DEADLINE_MS = 20_000;

/**
 * POST /trips. Never retried here or by the caller: a lost response may still have created the
 * trip, and a second attempt would create a duplicate. The only retry in the stack is
 * `apiFetch`'s single re-send after a 401, which is safe because a 401 means the request was
 * rejected by authentication before any trip was created. Whether a failure leaves the outcome
 * unknown is decided by `isUncertainOutcome` (describeError.ts): network, timeout, 5xx and a 2xx
 * with an unreadable or unexpected body (`invalid_response`, whatever the status was).
 *
 * The whole operation is bounded by `deadlineMs`: when it runs out the in-flight request is aborted
 * (and nothing is sent if it had not started yet) and the call rejects with a `timeout` ApiError,
 * which is an uncertain outcome. The request may still have reached the server.
 */
export async function createTrip(
  input: CreateTripInput,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = CREATE_TRIP_DEADLINE_MS,
): Promise<TripDto> {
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
  const request = apiFetch<unknown>('/trips', {
    method: 'POST',
    json: input,
    signal: controller.signal,
    expectUserId,
  });

  try {
    return asTrip(await Promise.race([request, deadline]));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}
