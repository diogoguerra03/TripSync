import { supabase } from '@/lib/supabase';

import { ApiError } from './client';
import {
  applySuggestions,
  readSuggestions,
  suggestItinerary,
  type SuggestionRequest,
} from './suggestions';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const fetchMock = jest.fn();
const session = { access_token: 'token', user: { id: 'user-1' } };
beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
  (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session }, error: null });
});

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const asked: SuggestionRequest = {
  dates: ['2099-03-12', '2099-03-14'],
  pace: 'balanced',
  interests: ['landmarks', 'food'],
};
const BASIS = 'a'.repeat(64);

const item = (n: number, over: Record<string, unknown> = {}) => ({
  id: `s${n}`,
  partOfDay: 'MORNING',
  interest: 'landmarks',
  activityCategory: 'SIGHTSEEING',
  name: `Place ${n}`,
  labels: { en: `Place ${n}`, pt: `Lugar ${n}` },
  location: {
    latitude: 38.7,
    longitude: -9.14,
    source: 'GEOAPIFY',
    placeId: `pid-${n}`,
    attribution: '© OpenStreetMap contributors',
  },
  wikidataId: null,
  ...over,
});
const answer = (over: Record<string, unknown> = {}) => ({
  origin: 'DETERMINISTIC',
  pace: 'balanced',
  days: [
    { date: '2099-03-12', suggestions: [item(1), item(2)] },
    { date: '2099-03-14', suggestions: [item(3, { interest: 'food' })] },
  ],
  landmarkCoverage: 'SNAPSHOT',
  landmarksMayBeIncomplete: false,
  interestsWithoutCandidates: [],
  fewerThanRequested: false,
  proposal: { token: 'AQ-secret-token', expiresAt: '2099-03-12T10:30:00Z', itineraryBasis: BASIS },
  ...over,
});

describe('readSuggestions', () => {
  it('reads a whole answer', () => {
    const read = readSuggestions(answer(), asked)!;
    expect(read.days.map((d) => d.suggestions.map((s) => s.id))).toEqual([['s1', 's2'], ['s3']]);
    expect(read.proposal?.token).toBe('AQ-secret-token');
    expect(read.origin).toBe('DETERMINISTIC');
    expect(read.days[0].suggestions[0].location.attribution).toBe('© OpenStreetMap contributors');
  });

  it('accepts a sparse answer and no proposal when nothing is suggested', () => {
    const empty = readSuggestions(
      answer({
        days: asked.dates.map((date) => ({ date, suggestions: [] })),
        proposal: null,
        fewerThanRequested: true,
        interestsWithoutCandidates: ['food'],
      }),
      asked,
    )!;
    expect(empty.proposal).toBeNull();
    expect(empty.fewerThanRequested).toBe(true);
    expect(empty.interestsWithoutCandidates).toEqual(['food']);
  });

  it('drops a proposal that comes with nothing to apply', () => {
    const read = readSuggestions(
      answer({ days: asked.dates.map((date) => ({ date, suggestions: [] })) }),
      asked,
    )!;
    expect(read.proposal).toBeNull();
  });

  it.each([
    ['AI as the origin', { origin: 'AI' }],
    ['another pace', { pace: 'relaxed' }],
    ['an unknown coverage', { landmarkCoverage: 'GREAT' }],
    ['a coverage that is not a text', { landmarkCoverage: null }],
    ['a flag that is not a boolean', { landmarksMayBeIncomplete: 'no' }],
    ['other dates', { days: [{ date: '2099-03-13', suggestions: [] }, answer().days[1]] }],
    ['dates in another order', { days: [answer().days[1], answer().days[0]] }],
    ['a missing day', { days: [answer().days[0]] }],
    ['an impossible date', { days: [{ date: '2099-02-30', suggestions: [] }, answer().days[1]] }],
    [
      'more places than the pace allows',
      {
        days: [
          { date: '2099-03-12', suggestions: [item(1), item(2), item(4), item(5)] },
          answer().days[1],
        ],
      },
    ],
    ['an interest nobody asked for', { interestsWithoutCandidates: ['nature'] }],
    ['a repeated missing interest', { interestsWithoutCandidates: ['food', 'food'] }],
    ['suggestions without a proposal', { proposal: null }],
    [
      'a proposal without a token',
      { proposal: { token: '', expiresAt: '2099-03-12T10:30:00Z', itineraryBasis: BASIS } },
    ],
    [
      'a proposal with an expiry that is not a time',
      { proposal: { token: 'x', expiresAt: 'soon', itineraryBasis: BASIS } },
    ],
    [
      'a proposal with a basis that is not a hash',
      { proposal: { token: 'x', expiresAt: '2099-03-12T10:30:00Z', itineraryBasis: 'abc' } },
    ],
    [
      'the same identifier twice',
      {
        days: [
          { date: '2099-03-12', suggestions: [item(1), item(1, { name: 'B' })] },
          answer().days[1],
        ],
      },
    ],
    [
      'the same place twice',
      {
        days: [
          { date: '2099-03-12', suggestions: [item(1), item(2, { location: item(1).location })] },
          answer().days[1],
        ],
      },
    ],
    [
      'an identifier that is not one of ours',
      { days: [{ date: '2099-03-12', suggestions: [item(1, { id: 's1,s2' })] }, answer().days[1]] },
    ],
    [
      'a part of the day that does not exist',
      {
        days: [
          { date: '2099-03-12', suggestions: [item(1, { partOfDay: 'NIGHT' })] },
          answer().days[1],
        ],
      },
    ],
    [
      'an interest nobody asked for in a place',
      {
        days: [
          { date: '2099-03-12', suggestions: [item(1, { interest: 'nature' })] },
          answer().days[1],
        ],
      },
    ],
    [
      'a category that does not exist',
      {
        days: [
          { date: '2099-03-12', suggestions: [item(1, { activityCategory: 'SPACE' })] },
          answer().days[1],
        ],
      },
    ],
    [
      'a place with no name',
      { days: [{ date: '2099-03-12', suggestions: [item(1, { name: '  ' })] }, answer().days[1]] },
    ],
    [
      'labels that are not texts',
      {
        days: [
          { date: '2099-03-12', suggestions: [item(1, { labels: { en: 3 } })] },
          answer().days[1],
        ],
      },
    ],
    [
      'a location outside the globe',
      {
        days: [
          {
            date: '2099-03-12',
            suggestions: [item(1, { location: { ...item(1).location, latitude: 91 } })],
          },
          answer().days[1],
        ],
      },
    ],
    [
      'a location from an unknown source',
      {
        days: [
          {
            date: '2099-03-12',
            suggestions: [item(1, { location: { ...item(1).location, source: 'GUESS' } })],
          },
          answer().days[1],
        ],
      },
    ],
    [
      'a place with no credit',
      {
        days: [
          {
            date: '2099-03-12',
            suggestions: [item(1, { location: { ...item(1).location, attribution: null } })],
          },
          answer().days[1],
        ],
      },
    ],
    [
      'a place without where it came from',
      {
        days: [
          {
            date: '2099-03-12',
            suggestions: [item(1, { location: { ...item(1).location, placeId: null } })],
          },
          answer().days[1],
        ],
      },
    ],
    [
      'an item that is not an object',
      { days: [{ date: '2099-03-12', suggestions: ['s1'] }, answer().days[1]] },
    ],
    [
      'a Wikidata id that is not one',
      {
        days: [
          { date: '2099-03-12', suggestions: [item(1, { wikidataId: 'abc' })] },
          answer().days[1],
        ],
      },
    ],
  ])('refuses %s', (_name, over) => {
    expect(readSuggestions(answer(over), asked)).toBeNull();
  });

  it.each([null, 'text', 3, [], {}])('refuses %p as a whole answer', (body) => {
    expect(readSuggestions(body, asked)).toBeNull();
  });
});

describe('suggestItinerary', () => {
  it('posts exactly the choices, for the signed-in user, and reads the answer', async () => {
    fetchMock.mockImplementation(async () => json(200, answer()));
    const read = await suggestItinerary('t 1', asked, undefined, 'user-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/trips\/t%201\/itinerary-suggestions$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual(asked);
    expect(read.days).toHaveLength(2);
  });

  it('throws an unreadable-response error for an answer it cannot trust, and never sends again', async () => {
    fetchMock.mockImplementation(async () => json(200, answer({ origin: 'AI' })));
    await expect(suggestItinerary('t1', asked, undefined, 'user-1')).rejects.toMatchObject({
      kind: 'invalid_response',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, undefined],
    [422, 'destination_not_found'],
    [429, 'suggestions_user_limit'],
    [503, 'suggestions_busy'],
  ])('carries the code and the wait of a %i refusal and sends once', async (status, code) => {
    fetchMock.mockImplementation(async () =>
      json(status, { status, code }, { 'Retry-After': '17' }),
    );
    const error = await suggestItinerary('t1', asked, undefined, 'user-1').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: 'http', status, code, retryAfterSeconds: 17 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('applySuggestions', () => {
  const input = {
    proposalToken: 'AQ-secret-token',
    suggestionIds: ['s1', 's3'],
    idempotencyKey: '6f1c2a9e-3b7d-4c1a-9f0e-2d5b8a7c4e11',
  };
  const done = {
    proposalId: 'p1',
    activities: [
      { suggestionId: 's1', activityId: '11111111-1111-4111-8111-111111111111' },
      { suggestionId: 's3', activityId: '22222222-2222-4222-8222-222222222222' },
    ],
  };

  it('posts only the token, the chosen ids and the key', async () => {
    fetchMock.mockImplementation(async () => json(200, done));
    const read = await applySuggestions('t1', input, 'user-1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/trips\/t1\/itinerary-suggestion-applications$/);
    expect(JSON.parse(init.body)).toEqual(input);
    expect(Object.keys(JSON.parse(init.body)).sort()).toEqual([
      'idempotencyKey',
      'proposalToken',
      'suggestionIds',
    ]);
    expect(read.activities).toHaveLength(2);
  });

  it.each([
    ['a missing activity', { ...done, activities: [done.activities[0]] }],
    [
      'an activity nobody chose',
      {
        ...done,
        activities: [
          ...done.activities,
          { suggestionId: 's9', activityId: '33333333-3333-4333-8333-333333333333' },
        ],
      },
    ],
    ['a repeated suggestion', { ...done, activities: [done.activities[0], done.activities[0]] }],
    [
      'an activity id that is not one',
      { ...done, activities: [{ suggestionId: 's1', activityId: 'x' }, done.activities[1]] },
    ],
    ['no proposal id', { activities: done.activities }],
    ['no list', { proposalId: 'p1' }],
  ])('refuses %s as unreadable, which is an uncertain outcome', async (_name, body) => {
    fetchMock.mockImplementation(async () => json(200, body));
    await expect(applySuggestions('t1', input, 'user-1')).rejects.toMatchObject({
      kind: 'invalid_response',
    });
  });

  it('sends the same body and key when it is called again', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    fetchMock.mockImplementation(async () => json(200, done));
    await applySuggestions('t1', input, 'user-1').catch(() => undefined);
    await applySuggestions('t1', input, 'user-1');
    const bodies = fetchMock.mock.calls.map(([, init]) => init.body);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe(bodies[1]);
  });
});
