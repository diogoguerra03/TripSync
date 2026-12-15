import { ApiError } from '@/api/client';
import type { SuggestionDto } from '@/api/suggestions';

import {
  STALE_MESSAGES,
  addLabel,
  alsoCalled,
  byPart,
  coverageNote,
  generateFailure,
  isAlreadyApplied,
  isLimitReached,
  maxLine,
  maxSuggestions,
  missingInterestsNote,
  staleReason,
} from './suggestionLogic';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const http = (status: number, code?: string, retryAfterSeconds?: number) =>
  new ApiError('http', status, 'raw provider text that must never be shown', {
    code,
    retryAfterSeconds,
  });
const place = (over: Partial<SuggestionDto>): SuggestionDto => ({
  id: 's1',
  partOfDay: 'MORNING',
  interest: 'landmarks',
  activityCategory: 'SIGHTSEEING',
  name: 'Torre de Belém',
  labels: {},
  location: { latitude: 1, longitude: 1, source: 'GEOAPIFY', placeId: 'p', attribution: 'a' },
  wikidataId: null,
  ...over,
});

describe('how many', () => {
  it('multiplies days by the pace', () => {
    expect(maxSuggestions(3, 'relaxed')).toBe(6);
    expect(maxSuggestions(2, 'balanced')).toBe(6);
    expect(maxSuggestions(3, 'intensive')).toBe(12);
    expect(maxLine(3, 'intensive')).toBe('Up to 12 suggestions (4 a day for 3 days).');
    expect(maxLine(1, 'relaxed')).toBe('Up to 2 suggestions (2 a day for 1 day).');
    expect(maxLine(0, 'balanced')).toBe('Choose at least one day.');
  });
  it('says one activity in the singular', () => {
    expect(addLabel(1)).toBe('Add 1 activity');
    expect(addLabel(5)).toBe('Add 5 activities');
  });
});

describe('the list', () => {
  it('groups a day by part of day in the order of the day, leaving out empty parts', () => {
    const groups = byPart([
      place({ id: 's1', partOfDay: 'EVENING' }),
      place({ id: 's2', partOfDay: 'MORNING' }),
      place({ id: 's3', partOfDay: 'MORNING' }),
    ]);
    expect(groups.map((g) => [g.part, g.items.map((i) => i.id)])).toEqual([
      ['MORNING', ['s2', 's3']],
      ['EVENING', ['s1']],
    ]);
  });
  it('names a second spelling only when it differs', () => {
    expect(alsoCalled(place({ labels: { en: 'Belém Tower' }, name: 'Torre de Belém' }))).toBe(
      'Belém Tower',
    );
    expect(alsoCalled(place({ labels: { en: 'torre de belém' } }))).toBeNull();
    expect(alsoCalled(place({ labels: {} }))).toBeNull();
    expect(alsoCalled(place({ labels: { ja: '東京タワー' }, name: 'Tokyo Tower' }))).toBe(
      '東京タワー',
    );
  });
  it('says what limits the landmarks, briefly', () => {
    expect(coverageNote('SNAPSHOT', false)).toBeNull();
    expect(coverageNote('NOT_APPLICABLE', false)).toBeNull();
    expect(coverageNote('LIMITED', false)).toMatch(/may be missing/);
    expect(coverageNote('STALE_SNAPSHOT', false)).toMatch(/a little old/);
    expect(coverageNote('SNAPSHOT', true)).toMatch(/may be missing/);
    expect(missingInterestsNote([])).toBeNull();
    expect(missingInterestsNote(['food', 'nightlife'])).toBe(
      'Nothing found for Food & drink, Nightlife.',
    );
  });
});

describe('a request for suggestions that fails', () => {
  const cases: [string, ApiError][] = [
    ['400', http(400)],
    ['422 not found', http(422, 'destination_not_found')],
    ['422 ambiguous', http(422, 'destination_ambiguous')],
    ['422 not enough', http(422, 'not_enough_places')],
    ['429', http(429, 'suggestions_user_limit', 30)],
    ['503 busy', http(503, 'suggestions_busy', 5)],
    ['503 quota', http(503, 'suggestions_quota_exhausted', 3600)],
    ['503 off', http(503, 'suggestions_unavailable')],
    ['503 provider', http(503, 'suggestions_provider_error')],
    ['503 timeout', http(503, 'suggestions_timeout')],
    ['500', http(500)],
    ['network', new ApiError('network', 0, 'raw')],
    ['timeout', new ApiError('timeout', 0, 'raw')],
    ['unreadable', new ApiError('invalid_response', 0, 'raw')],
  ];
  it.each(cases)('says %s in its own words, never the raw text', (_name, error) => {
    const failure = generateFailure(error);
    expect(failure.kind).toBe('message');
    if (failure.kind === 'message') {
      expect(failure.message).not.toMatch(/raw|provider text/);
      expect(failure.message.length).toBeGreaterThan(10);
    }
  });
  it('asks to wait for the time the server named, or a default', () => {
    expect(generateFailure(http(429, 'suggestions_user_limit', 30))).toMatchObject({ wait: 30 });
    expect(generateFailure(http(503, 'suggestions_busy', 5))).toMatchObject({ wait: 5 });
    expect(generateFailure(http(503, 'suggestions_quota_exhausted'))).toMatchObject({ wait: 60 });
    expect(generateFailure(http(503, 'suggestions_provider_error'))).not.toHaveProperty('wait');
  });
  it('leaves the session and the trip to the layers that own them', () => {
    expect(generateFailure(new ApiError('session_expired', 401, 'x'))).toEqual({ kind: 'silent' });
    expect(generateFailure(new ApiError('session_changed', 0, 'x'))).toEqual({ kind: 'silent' });
    expect(generateFailure(http(404))).toEqual({ kind: 'trip' });
  });
  it('says something plain for what it does not know', () => {
    expect(generateFailure(new Error('boom'))).toEqual({
      kind: 'message',
      message: 'Something went wrong. Try again.',
    });
  });
});

describe('an application that is refused', () => {
  it('names every refusal that makes the proposal useless', () => {
    expect(staleReason(http(410, 'proposal_expired'))).toBe('expired');
    expect(staleReason(http(400, 'invalid_proposal'))).toBe('invalid');
    expect(staleReason(http(409, 'itinerary_changed'))).toBe('changed');
    expect(staleReason(http(409, 'duplicate_place'))).toBe('duplicate');
    expect(staleReason(http(409, 'idempotency_conflict'))).toBe('conflict');
    expect(Object.keys(STALE_MESSAGES)).toHaveLength(5);
  });
  it('does not take other refusals for those', () => {
    expect(staleReason(http(409, 'activity_limit_reached'))).toBeNull();
    expect(staleReason(http(409, 'proposal_already_applied'))).toBeNull();
    expect(staleReason(http(400))).toBeNull();
    expect(staleReason(new ApiError('network', 0, 'x'))).toBeNull();
    expect(isLimitReached(http(409, 'activity_limit_reached'))).toBe(true);
    expect(isLimitReached(http(409, 'duplicate_place'))).toBe(false);
    expect(isAlreadyApplied(http(409, 'proposal_already_applied'))).toBe(true);
    expect(isAlreadyApplied(http(409, 'itinerary_changed'))).toBe(false);
  });
});
