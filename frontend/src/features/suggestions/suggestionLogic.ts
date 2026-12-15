import { ApiError } from '@/api/client';
import { isUncertainOutcome } from '@/api/describeError';
import {
  MAX_DATES,
  MAX_INTERESTS,
  PER_DAY,
  type Interest,
  type LandmarkCoverage,
  type Pace,
  type PartOfDay,
  type SuggestionDto,
  type SuggestionsDto,
} from '@/api/suggestions';
import { formatShortDate } from '@/features/trips/format';

const PACE_NAMES: Record<Pace, string> = {
  relaxed: 'Relaxed',
  balanced: 'Balanced',
  intensive: 'Intensive',
};

/** Each pace with what it means in places: "Relaxed (2 per day)". */
export const PACE_OPTIONS: { value: Pace; label: string }[] = (
  ['relaxed', 'balanced', 'intensive'] as const
).map((value) => ({ value, label: `${PACE_NAMES[value]} (${PER_DAY[value]} per day)` }));

export const INTEREST_LABELS: Record<Interest, string> = {
  landmarks: 'Landmarks',
  museums: 'Museums',
  food: 'Food & drink',
  nature: 'Nature',
  shopping: 'Shopping',
  nightlife: 'Nightlife',
};

/** What one place is, said singly (a row of the list). */
export const INTEREST_KIND: Record<Interest, string> = {
  landmarks: 'Landmark',
  museums: 'Museum',
  food: 'Food & drink',
  nature: 'Nature',
  shopping: 'Shopping',
  nightlife: 'Nightlife',
};

export const PART_LABELS: Record<PartOfDay, string> = {
  MORNING: 'Morning',
  AFTERNOON: 'Afternoon',
  EVENING: 'Evening',
};

const PART_ORDER: PartOfDay[] = ['MORNING', 'AFTERNOON', 'EVENING'];

export const paceLabel = (pace: Pace) => PACE_NAMES[pace];

/** Said where a day or interest cannot be chosen because the limit is reached. */
export const DATES_FULL_REASON = `Unavailable: you can choose up to ${MAX_DATES} days. Deselect one to choose another.`;
export const INTERESTS_FULL_REASON = `Unavailable: you can choose up to ${MAX_INTERESTS} interests. Deselect one to choose another.`;

/** The most places a request can bring back. */
export const maxSuggestions = (dateCount: number, pace: Pace) => dateCount * PER_DAY[pace];

export function maxLine(dateCount: number, pace: Pace): string {
  const max = maxSuggestions(dateCount, pace);
  if (dateCount === 0) return 'Choose at least one day.';
  const perDay = PER_DAY[pace];
  return `Up to ${max} ${max === 1 ? 'suggestion' : 'suggestions'} (${perDay} a day for ${dateCount} ${
    dateCount === 1 ? 'day' : 'days'
  }).`;
}

/**
 * A day's heading: its number in the TRIP, so that days chosen apart read as what they are ("Day 1",
 * "Day 4"), and its date. A date outside the trip's days (never expected) is named by its date alone.
 */
export function dayHeading(date: string, tripDays: readonly string[]): string {
  const when = formatShortDate(date) ?? date;
  const index = tripDays.indexOf(date);
  return index < 0 ? when : `Day ${index + 1} · ${when}`;
}

export const countLabel = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

export const addLabel = (count: number) => `Add ${countLabel(count, 'activity', 'activities')}`;

/** A day's suggestions by part of day, in the order of the day. Empty parts are left out. */
export function byPart(suggestions: readonly SuggestionDto[]) {
  return PART_ORDER.map((part) => ({
    part,
    items: suggestions.filter((s) => s.partOfDay === part),
  })).filter((group) => group.items.length > 0);
}

export const allIds = (answer: SuggestionsDto) =>
  answer.days.flatMap((day) => day.suggestions.map((s) => s.id));

/** A second name worth showing under the first: another spelling of it in some language. */
export function alsoCalled(suggestion: SuggestionDto): string | null {
  const own = suggestion.name.trim().toLowerCase();
  const labels = suggestion.labels;
  const preferred = labels.en ?? Object.values(labels)[0];
  return preferred && preferred.trim().toLowerCase() !== own ? preferred : null;
}

export const TIMES_NOTE = 'Suggested times are flexible. Opening hours are not verified.';
export const RULES_NOTE = 'Chosen by simple rules from place data, in your trip’s area.';

/** The coverage of landmarks, said briefly and only when it limits what is offered. */
export function coverageNote(coverage: LandmarkCoverage, mayBeIncomplete: boolean): string | null {
  if (coverage === 'LIMITED') {
    return 'Well-known landmarks and museums may be missing for this destination.';
  }
  if (coverage === 'STALE_SNAPSHOT') {
    return 'Our landmark data for this destination is a little old, so some well-known places may be missing.';
  }
  return mayBeIncomplete ? 'Some well-known landmarks or museums may be missing.' : null;
}

export function missingInterestsNote(missing: readonly Interest[]): string | null {
  if (missing.length === 0) return null;
  return `Nothing found for ${missing.map((i) => INTEREST_LABELS[i]).join(', ')}.`;
}

export function sparseNote(found: number, max: number): string {
  return `Only ${found} of up to ${max} places could be found, so some days are lighter.`;
}

/** A confirmation that says how many were added. */
export const addedTitle = (count: number) => `${countLabel(count, 'activity', 'activities')} added`;

/** The default wait when the server refuses without saying how long. */
export const DEFAULT_WAIT_SECONDS = 60;

export type GenerateFailure =
  /** The session layer deals with it. */
  | { kind: 'silent' }
  /** The trip is not there for this account (any more). */
  | { kind: 'trip' }
  /** Shown over the choices. `wait`: seconds the server asked to wait. */
  | { kind: 'message'; message: string; wait?: number };

const code = (error: ApiError) => error.code ?? '';

/** What went wrong with a request for suggestions, in words that never repeat what the server said. */
export function generateFailure(error: unknown): GenerateFailure {
  if (!(error instanceof ApiError)) return { kind: 'message', message: GENERIC };
  if (error.kind === 'session_expired' || error.kind === 'session_changed') {
    return { kind: 'silent' };
  }
  if (error.kind === 'network') {
    return { kind: 'message', message: 'Could not reach the server. Check your connection.' };
  }
  if (error.kind === 'timeout') {
    return { kind: 'message', message: 'Finding places took too long. Try again in a moment.' };
  }
  if (error.kind === 'invalid_response') {
    return { kind: 'message', message: 'The server sent an answer we could not use. Try again.' };
  }
  const wait = error.retryAfterSeconds ?? DEFAULT_WAIT_SECONDS;
  switch (error.status) {
    case 400:
      return {
        kind: 'message',
        message: 'Those choices could not be used. Check the days and interests and try again.',
      };
    case 404:
      return { kind: 'trip' };
    case 422:
      switch (code(error)) {
        case 'destination_not_found':
          return {
            kind: 'message',
            message:
              'We could not find this trip’s destination on the map, so there is nothing to suggest. Check the destination in the trip’s details.',
          };
        case 'destination_ambiguous':
          return {
            kind: 'message',
            message:
              'This trip’s destination matches several places. Make it more specific in the trip’s details.',
          };
        case 'not_enough_places':
          return {
            kind: 'message',
            message: 'There are not enough places here to suggest anything. Try other interests.',
          };
      }
      return { kind: 'message', message: GENERIC };
    case 429:
      return {
        kind: 'message',
        message: 'You have used your suggestions for now. You can try again later.',
        wait,
      };
    case 503:
      switch (code(error)) {
        case 'suggestions_busy':
          return {
            kind: 'message',
            message: 'Suggestions are busy right now. Nothing was changed.',
            wait,
          };
        case 'suggestions_quota_exhausted':
          return {
            kind: 'message',
            message: 'Suggestions have reached their limit for today. Please try again later.',
            wait,
          };
        case 'suggestions_unavailable':
          return { kind: 'message', message: 'Suggestions are not available right now.' };
        case 'suggestions_timeout':
          return {
            kind: 'message',
            message: 'Finding places took too long. Try again in a moment.',
          };
        case 'suggestions_provider_error':
          return {
            kind: 'message',
            message: 'The place service did not answer. Try again in a moment.',
          };
      }
      return { kind: 'message', message: 'Suggestions are not available right now.' };
    default:
      return {
        kind: 'message',
        message:
          error.status >= 500 ? 'Something went wrong on our side. Try again later.' : GENERIC,
      };
  }
}

const GENERIC = 'Something went wrong. Try again.';

export const STALE_MESSAGES = {
  expired: 'These suggestions have expired. Nothing was added. Suggest again for fresh ones.',
  invalid: 'These suggestions can no longer be used. Nothing was added. Suggest again.',
  changed:
    'The itinerary changed after these suggestions were made, so nothing was added. Suggest again.',
  duplicate:
    'One of these places is already in the itinerary, so nothing was added. Suggest again.',
  conflict: 'This request could not be completed, and nothing was added. Suggest again.',
} as const;

export type StaleReason = keyof typeof STALE_MESSAGES;

export const LIMIT_MESSAGE =
  'The itinerary can hold at most 500 activities, so these cannot all be added. Choose fewer.';
export const ALREADY_APPLIED_MESSAGE =
  'These suggestions were already added to the itinerary. It has been reloaded.';
export const NOT_RELOADED_NOTE = ' We could not reload the itinerary; use Reload to check it.';
export const UNCERTAIN_MESSAGE =
  'We could not confirm whether these activities were added. Trying again is safe: nothing is added twice.';
export const FAILED_MESSAGE = 'The activities were not added. Nothing was changed.';

/** The refusal of an application that is final for this request, as the reason it is out of date. */
export function staleReason(error: ApiError): StaleReason | null {
  if (error.kind !== 'http') return null;
  switch (`${error.status}:${code(error)}`) {
    case '410:proposal_expired':
      return 'expired';
    case '400:invalid_proposal':
      return 'invalid';
    case '409:itinerary_changed':
      return 'changed';
    case '409:duplicate_place':
      return 'duplicate';
    case '409:idempotency_conflict':
      return 'conflict';
    default:
      return null;
  }
}

export const isLimitReached = (error: ApiError) =>
  error.kind === 'http' && error.status === 409 && code(error) === 'activity_limit_reached';
export const isAlreadyApplied = (error: ApiError) =>
  error.kind === 'http' && error.status === 409 && code(error) === 'proposal_already_applied';
export { isUncertainOutcome };
