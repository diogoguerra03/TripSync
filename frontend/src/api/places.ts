import { isPlace, type PlaceDto } from './activities';
import { ApiError, apiFetch } from './client';

/**
 * One suggestion of `POST /trips/{tripId}/places/search`. `name`, `address` and `place` can be sent
 * as they are for an activity. The other fields only tell similar names apart and are `null` when
 * the provider did not say: nothing here is made up.
 */
export type PlaceSuggestionDto = {
  name: string;
  address: string | null;
  category: string | null;
  resultType: string | null;
  city: string | null;
  country: string | null;
  place: PlaceDto;
};

/** A credit to show, with its link, wherever the suggestions are shown. */
export type PlaceCredit = { text: string; url: string };

export type PlaceSearchResult = { items: PlaceSuggestionDto[]; attribution: PlaceCredit[] };

const MAX_ITEMS = 5;
/** The backend gives its provider 4 s; this also covers the way there and back. */
const SEARCH_TIMEOUT_MS = 8_000;

const textOrNull = (value: unknown) => value === null || typeof value === 'string';

function isSuggestion(value: unknown): value is PlaceSuggestionDto {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.name === 'string' &&
    s.name !== '' &&
    textOrNull(s.address) &&
    textOrNull(s.category) &&
    textOrNull(s.resultType) &&
    textOrNull(s.city) &&
    textOrNull(s.country) &&
    isPlace(s.place)
  );
}

/** Only an https address is ever opened. */
function isCredit(value: unknown): value is PlaceCredit {
  if (typeof value !== 'object' || value === null) return false;
  const c = value as Record<string, unknown>;
  return typeof c.text === 'string' && typeof c.url === 'string' && c.url.startsWith('https://');
}

/**
 * Searches places for a trip. A POST, so the text stays out of URLs. Never retried here, and the
 * answer of a search that was abandoned (`signal`) is not used.
 */
export async function searchPlaces(
  tripId: string,
  input: { query: string; language: string },
  signal: AbortSignal | undefined,
  expectUserId: string,
): Promise<PlaceSearchResult> {
  const body = await apiFetch<unknown>(`/trips/${encodeURIComponent(tripId)}/places/search`, {
    method: 'POST',
    json: input,
    signal,
    expectUserId,
    timeoutMs: SEARCH_TIMEOUT_MS,
  });
  const { items, attribution } = (body ?? {}) as { items?: unknown; attribution?: unknown };
  if (
    !Array.isArray(items) ||
    !items.every(isSuggestion) ||
    !Array.isArray(attribution) ||
    !attribution.every(isCredit)
  ) {
    throw new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
  }
  return { items: items.slice(0, MAX_ITEMS), attribution };
}
