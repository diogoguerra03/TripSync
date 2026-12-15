import { ACTIVITY_CATEGORIES, isPlace, type ActivityCategory, type PlaceDto } from './activities';
import { ApiError, apiFetch } from './client';
import { withDeadline } from './deadline';

/** What the user may ask for, as the server names it. */
export const PACES = ['relaxed', 'balanced', 'intensive'] as const;
export const INTERESTS = [
  'landmarks',
  'museums',
  'food',
  'nature',
  'shopping',
  'nightlife',
] as const;
export const PARTS_OF_DAY = ['MORNING', 'AFTERNOON', 'EVENING'] as const;
export const LANDMARK_COVERAGES = [
  'SNAPSHOT',
  'STALE_SNAPSHOT',
  'LIMITED',
  'NOT_APPLICABLE',
] as const;

export type Pace = (typeof PACES)[number];
export type Interest = (typeof INTERESTS)[number];
export type PartOfDay = (typeof PARTS_OF_DAY)[number];
export type LandmarkCoverage = (typeof LANDMARK_COVERAGES)[number];

/** How many places a day holds at each pace (the server's own table). */
export const PER_DAY: Record<Pace, number> = { relaxed: 2, balanced: 3, intensive: 4 };
export const MAX_DATES = 3;
export const MAX_INTERESTS = 5;

export type SuggestionRequest = { dates: string[]; pace: Pace; interests: Interest[] };

export type SuggestionDto = {
  /** `s1`, `s2`, ...: only meaningful together with the proposal of the same answer. */
  id: string;
  partOfDay: PartOfDay;
  interest: Interest;
  activityCategory: ActivityCategory;
  name: string;
  labels: Record<string, string>;
  location: PlaceDto;
  wikidataId: string | null;
};

export type SuggestionDay = { date: string; suggestions: SuggestionDto[] };

/** What applying needs. The token is secret to this screen: it is never stored, shown or logged. */
export type ProposalDto = { token: string; expiresAt: string; itineraryBasis: string };

export type SuggestionsDto = {
  origin: 'DETERMINISTIC';
  pace: Pace;
  days: SuggestionDay[];
  landmarkCoverage: LandmarkCoverage;
  landmarksMayBeIncomplete: boolean;
  interestsWithoutCandidates: Interest[];
  fewerThanRequested: boolean;
  /** Null when nothing is suggested. */
  proposal: ProposalDto | null;
};

export type ApplicationInput = {
  proposalToken: string;
  suggestionIds: string[];
  idempotencyKey: string;
};

export type ApplicationDto = {
  proposalId: string;
  activities: { suggestionId: string; activityId: string }[];
};

/** Generating may wait for a place provider (the server gives up after about 20 s). */
export const SUGGEST_DEADLINE_MS = 30_000;
export const APPLY_DEADLINE_MS = 20_000;
/** The server accepts up to 96 KiB of body: a token is far below that. */
const MAX_TOKEN_LENGTH = 90_000;
const MAX_NAME_LENGTH = 400;
const MAX_LABELS = 40;
const MAX_ATTRIBUTION_LENGTH = 1_000;
const ID = /^s[1-9][0-9]?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BASIS = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max;

const unreadable = () =>
  new ApiError('invalid_response', 0, 'The server sent an unreadable response.');

function labelsOf(value: unknown): Record<string, string> | null {
  if (!record(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > MAX_LABELS) return null;
  for (const [language, label] of entries) {
    if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(language) || !text(label, MAX_NAME_LENGTH)) {
      return null;
    }
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

function suggestionOf(value: unknown, wanted: ReadonlySet<Interest>): SuggestionDto | null {
  if (!record(value)) return null;
  const { id, partOfDay, interest, activityCategory, name, location, wikidataId } = value;
  const labels = labelsOf(value.labels);
  if (
    typeof id !== 'string' ||
    !ID.test(id) ||
    !oneOf(PARTS_OF_DAY, partOfDay) ||
    !oneOf(INTERESTS, interest) ||
    !wanted.has(interest) ||
    !oneOf(ACTIVITY_CATEGORIES, activityCategory) ||
    !text(name, MAX_NAME_LENGTH) ||
    labels === null ||
    !isPlace(location) ||
    // A place that is shown must be credited, and one that is saved must say where it came from.
    !text(location.attribution, MAX_ATTRIBUTION_LENGTH) ||
    !text(location.placeId, 512) ||
    !(wikidataId === null || wikidataId === undefined || /^Q[1-9][0-9]*$/.test(String(wikidataId)))
  ) {
    return null;
  }
  return {
    id,
    partOfDay,
    interest,
    activityCategory,
    name,
    labels,
    location,
    wikidataId: typeof wikidataId === 'string' ? wikidataId : null,
  };
}

/** Whether `value` is a calendar date, as text. */
function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function proposalOf(value: unknown): ProposalDto | null {
  if (!record(value)) return null;
  const { token, expiresAt, itineraryBasis } = value;
  if (
    typeof token !== 'string' ||
    token === '' ||
    token.length > MAX_TOKEN_LENGTH ||
    typeof expiresAt !== 'string' ||
    Number.isNaN(Date.parse(expiresAt)) ||
    typeof itineraryBasis !== 'string' ||
    !BASIS.test(itineraryBasis)
  ) {
    return null;
  }
  return { token, expiresAt, itineraryBasis };
}

/**
 * The answer to a request, or `null` when it is not what the server promises: wrong dates or pace,
 * more places than the pace allows, a place nobody asked for, a place without a credit or without
 * where it came from, repeated identifiers, or suggestions that cannot be applied.
 */
export function readSuggestions(body: unknown, asked: SuggestionRequest): SuggestionsDto | null {
  if (!record(body) || body.origin !== 'DETERMINISTIC' || body.pace !== asked.pace) return null;
  if (!oneOf(LANDMARK_COVERAGES, body.landmarkCoverage)) return null;
  if (
    typeof body.landmarksMayBeIncomplete !== 'boolean' ||
    typeof body.fewerThanRequested !== 'boolean' ||
    !Array.isArray(body.days) ||
    body.days.length !== asked.dates.length ||
    !Array.isArray(body.interestsWithoutCandidates)
  ) {
    return null;
  }
  const wanted = new Set(asked.interests);
  const missing = body.interestsWithoutCandidates;
  if (
    !missing.every((i): i is Interest => oneOf(INTERESTS, i) && wanted.has(i)) ||
    new Set(missing).size !== missing.length
  ) {
    return null;
  }
  const seen = new Set<string>();
  const places = new Set<string>();
  const days: SuggestionDay[] = [];
  for (let i = 0; i < body.days.length; i++) {
    const day: unknown = body.days[i];
    if (!record(day) || !isDate(day.date) || day.date !== asked.dates[i]) return null;
    if (!Array.isArray(day.suggestions) || day.suggestions.length > PER_DAY[asked.pace]) {
      return null;
    }
    const suggestions: SuggestionDto[] = [];
    for (const item of day.suggestions) {
      const suggestion = suggestionOf(item, wanted);
      if (!suggestion || seen.has(suggestion.id)) return null;
      // The same place twice in one answer would be a defect of the server.
      const place = `${suggestion.location.source}:${suggestion.location.placeId}`;
      if (places.has(place)) return null;
      seen.add(suggestion.id);
      places.add(place);
      suggestions.push(suggestion);
    }
    days.push({ date: day.date, suggestions });
  }
  const proposal = body.proposal === null ? null : proposalOf(body.proposal);
  if (body.proposal !== null && proposal === null) return null;
  // Something to choose from, and nothing to choose it with: it could never be applied.
  if (seen.size > 0 && proposal === null) return null;
  return {
    origin: 'DETERMINISTIC',
    pace: asked.pace,
    days,
    landmarkCoverage: body.landmarkCoverage,
    landmarksMayBeIncomplete: body.landmarksMayBeIncomplete,
    interestsWithoutCandidates: missing as Interest[],
    fewerThanRequested: body.fewerThanRequested,
    proposal: seen.size > 0 ? proposal : null,
  };
}

/**
 * Asks for suggestions. Writes nothing and is never repeated by itself: the server limits how often
 * it may be asked, and a retry would spend that.
 */
export async function suggestItinerary(
  tripId: string,
  input: SuggestionRequest,
  signal: AbortSignal | undefined,
  expectUserId: string,
): Promise<SuggestionsDto> {
  const body = await withDeadline(
    (bounded) =>
      apiFetch<unknown>(`/trips/${encodeURIComponent(tripId)}/itinerary-suggestions`, {
        method: 'POST',
        json: input,
        signal: bounded,
        expectUserId,
        timeoutMs: SUGGEST_DEADLINE_MS,
      }),
    signal,
    SUGGEST_DEADLINE_MS,
  );
  const read = readSuggestions(body, input);
  if (!read) throw unreadable();
  return read;
}

/**
 * Adds the chosen suggestions, all or none. The same input (token, ids and key) may be sent again
 * after an outcome that is not known: the server then answers as it did the first time and adds
 * nothing twice.
 */
export async function applySuggestions(
  tripId: string,
  input: ApplicationInput,
  expectUserId: string,
): Promise<ApplicationDto> {
  const body = await withDeadline(
    (signal) =>
      apiFetch<unknown>(`/trips/${encodeURIComponent(tripId)}/itinerary-suggestion-applications`, {
        method: 'POST',
        json: input,
        signal,
        expectUserId,
        timeoutMs: APPLY_DEADLINE_MS,
      }),
    undefined,
    APPLY_DEADLINE_MS,
  );
  if (!record(body) || typeof body.proposalId !== 'string' || !Array.isArray(body.activities)) {
    throw unreadable();
  }
  const sent = new Set(input.suggestionIds);
  const created: ApplicationDto['activities'] = [];
  const done = new Set<string>();
  for (const item of body.activities as unknown[]) {
    if (
      !record(item) ||
      typeof item.suggestionId !== 'string' ||
      !sent.has(item.suggestionId) ||
      done.has(item.suggestionId) ||
      typeof item.activityId !== 'string' ||
      !UUID.test(item.activityId)
    ) {
      throw unreadable();
    }
    done.add(item.suggestionId);
    created.push({ suggestionId: item.suggestionId, activityId: item.activityId });
  }
  // All or none: an answer that leaves one out is not the one the server gives.
  if (created.length !== sent.size) throw unreadable();
  return { proposalId: body.proposalId, activities: created };
}
