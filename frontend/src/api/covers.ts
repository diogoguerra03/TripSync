import { ApiError, apiFetch } from './client';
import { parseCover, type TripCoverDto } from './coverData';
import { withDeadline } from './deadline';
import { asTrip, UPDATE_TRIP_DEADLINE_MS, type TripDto } from './trips';

export const MAX_COVER_PAGES = 5;
/** The backend gives its provider 4 s; this also covers the way there and back. */
const SEARCH_TIMEOUT_MS = 8_000;

export type CoverSearchResult = { items: TripCoverDto[]; page: number; totalPages: number };

const path = (tripId: string) => `/trips/${encodeURIComponent(tripId)}/cover`;

/**
 * Searches cover photographs (owner only). A POST, so the text stays out of URLs. Each call spends
 * from a small shared quota: it is made only when the user asks, and never retried here. A result
 * that cannot be shown safely and credited is left out.
 */
export async function searchCovers(
  tripId: string,
  input: { query: string; page: number },
  signal: AbortSignal | undefined,
  expectUserId: string,
): Promise<CoverSearchResult> {
  const body = await apiFetch<unknown>(`${path(tripId)}/search`, {
    method: 'POST',
    json: input,
    signal,
    expectUserId,
    timeoutMs: SEARCH_TIMEOUT_MS,
  });
  const { items, page, totalPages } = (body ?? {}) as Record<string, unknown>;
  if (!Array.isArray(items) || typeof page !== 'number' || !Number.isInteger(totalPages)) {
    throw new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
  }
  return {
    items: items.flatMap((item) => parseCover(item) ?? []),
    page,
    totalPages: Math.max(0, Math.min(totalPages as number, MAX_COVER_PAGES)),
  };
}

/**
 * Makes this photograph the trip's cover. Only its id is sent. The same one again changes nothing
 * on the server, which also tells the provider about the choice: never the app.
 */
export function selectCover(
  tripId: string,
  photoId: string,
  expectUserId: string,
): Promise<TripDto> {
  return write(path(tripId), { method: 'PUT', json: { photoId }, expectUserId });
}

export function removeCover(tripId: string, expectUserId: string): Promise<TripDto> {
  return write(path(tripId), { method: 'DELETE', expectUserId });
}

async function write(
  url: string,
  init: { method: string; json?: unknown; expectUserId: string },
): Promise<TripDto> {
  return asTrip(
    await withDeadline(
      (signal) => apiFetch<unknown>(url, { ...init, signal, timeoutMs: UPDATE_TRIP_DEADLINE_MS }),
      undefined,
      UPDATE_TRIP_DEADLINE_MS,
    ),
  );
}
