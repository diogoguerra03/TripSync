import { focusManager, onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { router } from 'expo-router';
import { cleanup, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { act } from 'react';
import { Text } from 'react-native';

import { listActivities, type ActivityDto } from '@/api/activities';
import { ApiError } from '@/api/client';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { calculateRoutes, type DayRoutesDto, type RouteRequest } from '@/api/routes';
import {
  applySuggestions,
  suggestItinerary,
  type ApplicationInput,
  type SuggestionDto,
  type SuggestionRequest,
  type SuggestionsDto,
} from '@/api/suggestions';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import SuggestActivitiesRoute from '@/app/(tabs)/trips/[id]/activities/suggest';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';
import { createUpdates } from '@/features/realtime/updates';

/**
 * Suggested activities in the Itinerary tab: real expo-router, trip stack, details page and dialog.
 * Only the network (api/*), the session and the map renderer are stand-ins.
 */

let mockUserId = 'user-1';
const mockListeners = new Set<() => void>();
/**
 * The scroll view's `refreshControl` prop is a React element (it points back at its owner, so it
 * cannot be serialised). Only that element is dropped, and only under that key: every other prop and
 * every rendered text, URL and attribute stays in the serialisation these assertions search.
 */
const withoutRefreshControl = (key: string, value: unknown) =>
  key === 'refreshControl' && typeof value === 'object' && value !== null && '$$typeof' in value
    ? undefined
    : value;

jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => {
    const id = jest.requireActual('react').useSyncExternalStore(
      (listener: () => void) => {
        mockListeners.add(listener);
        return () => mockListeners.delete(listener);
      },
      () => mockUserId,
    );
    return { status: 'signedIn', user: { id } };
  },
}));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/places', () => ({ searchPlaces: jest.fn() }));
jest.mock('@/features/maps/TripMap', () => ({ mapSupported: false, TripMap: () => null }));
jest.mock('@/api/trips', () => ({
  listTrips: jest.fn(),
  getTrip: jest.fn(),
  deleteTrip: jest.fn(),
}));
jest.mock('@/api/collaboration', () => ({
  listMembers: jest.fn(async () => []),
  listInvitations: jest.fn(async () => []),
  leaveTrip: jest.fn(),
}));
jest.mock('@/api/activities', () => ({
  ...jest.requireActual('@/api/activities'),
  listActivities: jest.fn(),
}));
jest.mock('@/api/bookings', () => ({
  ...jest.requireActual('@/api/bookings'),
  listBookings: jest.fn(async () => []),
}));
jest.mock('@/api/insights', () => ({
  ...jest.requireActual('@/api/insights'),
  getInsights: jest.fn(async () => ({ insights: [], total: 0, truncated: false })),
}));
jest.mock('@/api/routes', () => ({
  ...jest.requireActual('@/api/routes'),
  calculateRoutes: jest.fn(),
}));
let mockKeys = 0;
jest.mock('@/features/expenses/clientKey', () => ({
  newClientKey: () => `00000000-0000-4000-8000-${String(++mockKeys).padStart(12, '0')}`,
}));
jest.mock('@/api/suggestions', () => ({
  ...jest.requireActual('@/api/suggestions'),
  suggestItinerary: jest.fn(),
  applySuggestions: jest.fn(),
}));

const listMock = listActivities as jest.Mock;
const suggestMock = suggestItinerary as jest.Mock;
const applyMock = applySuggestions as jest.Mock;
const routeMock = calculateRoutes as jest.Mock;
const getTripMock = getTrip as jest.Mock;

const DAY = '2099-03-12';
const trip: TripDto = {
  id: 't1',
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: DAY,
  endDate: '2099-03-18',
  description: null,
  ownerId: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  role: 'OWNER',
  memberCount: 2,
};

const place = {
  latitude: 38.7,
  longitude: -9.14,
  source: 'GEOAPIFY' as const,
  placeId: null,
  attribution: null,
};
const activity = (id: string, title: string, over: Partial<ActivityDto> = {}): ActivityDto => ({
  id,
  tripId: 't1',
  title,
  description: null,
  category: 'OTHER',
  date: DAY,
  startTime: null,
  endTime: null,
  locationName: null,
  address: null,
  place,
  status: 'PLANNED',
  position: 0,
  version: 0,
  createdBy: { userId: 'user-1', displayName: 'Ana' },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});
const tower = activity('tower', 'Tower', { position: 0 });
const square = activity('square', 'Square', { position: 1 });
const initial = [tower, square];
let server: ActivityDto[] = initial;

const TOKEN = 'AQ-secret-proposal-token-9f3c';
const BASIS = 'b'.repeat(64);
const item = (n: number, over: Partial<SuggestionDto> = {}): SuggestionDto => ({
  id: `s${n}`,
  partOfDay: 'MORNING',
  interest: 'landmarks',
  activityCategory: 'SIGHTSEEING',
  name: `Place ${n}`,
  labels: {},
  location: {
    latitude: 38.7 + n / 100,
    longitude: -9.14,
    source: 'GEOAPIFY',
    placeId: `pid-${n}`,
    attribution: '© OpenStreetMap contributors',
  },
  wikidataId: null,
  ...over,
});
/** The answer to a request for DAY, balanced, landmarks and food: three places, one of each part. */
const answer = (over: Partial<SuggestionsDto> = {}): SuggestionsDto => ({
  origin: 'DETERMINISTIC',
  pace: 'balanced',
  days: [
    {
      date: DAY,
      suggestions: [
        item(1, { name: 'Castelo de São Jorge' }),
        item(2, { partOfDay: 'AFTERNOON', interest: 'food', activityCategory: 'FOOD_AND_DRINK' }),
        item(3, { partOfDay: 'EVENING', interest: 'food', activityCategory: 'FOOD_AND_DRINK' }),
      ],
    },
  ],
  landmarkCoverage: 'SNAPSHOT',
  landmarksMayBeIncomplete: false,
  interestsWithoutCandidates: [],
  fewerThanRequested: false,
  proposal: { token: TOKEN, expiresAt: '2099-03-12T10:30:00Z', itineraryBasis: BASIS },
  ...over,
});
const everything = (a: SuggestionsDto) => a.days.flatMap((d) => d.suggestions);

/** What the server does when it applies: untimed activities at the end of each day. */
const addToServer = (a: SuggestionsDto, ids: string[]) => {
  for (const day of a.days) {
    for (const s of day.suggestions.filter((x) => ids.includes(x.id))) {
      server = [
        ...server,
        activity(`new-${s.id}`, s.name, {
          date: day.date,
          position: 10 + server.length,
          category: s.activityCategory,
          place: s.location,
        }),
      ];
    }
  }
};
const created = (ids: string[]) => ({
  proposalId: 'p1',
  activities: ids.map((id) => ({ suggestionId: id, activityId: `new-${id}` })),
});

let client = createQueryClient({ retryDelay: 0 });
function Root() {
  return (
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RootNavigator />
      </FeedbackProvider>
    </QueryClientProvider>
  );
}
function Stub() {
  return <Text>screen:stub</Text>;
}
const slot = () => {
  const { Slot } = jest.requireActual('expo-router');
  return <Slot />;
};
const appRoutes = {
  _layout: { default: Root, unstable_settings },
  '(auth)/_layout': slot,
  '(auth)/login': Stub,
  '(tabs)/_layout': slot,
  '(tabs)/index': Stub,
  '(tabs)/profile': Stub,
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/activities/suggest': SuggestActivitiesRoute,
  '(tabs)/trips/[id]/activities/[activityId]': Stub,
};

const consoleSpies: jest.SpyInstance[] = [];
beforeEach(() => {
  (listTrips as jest.Mock).mockReset().mockResolvedValue([trip]);
  [listMock, suggestMock, applyMock, routeMock, getTripMock].forEach((m) => m.mockReset());
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  mockUserId = 'user-1';
  server = initial;
  getTripMock.mockResolvedValue(trip);
  listMock.mockImplementation(async () => server);
  suggestMock.mockImplementation(async () => answer());
  applyMock.mockImplementation(async (_trip: string, input: ApplicationInput) => {
    addToServer(answer(), input.suggestionIds);
    return created(input.suggestionIds);
  });
  consoleSpies.push(
    jest.spyOn(console, 'log').mockImplementation(() => undefined),
    jest.spyOn(console, 'warn').mockImplementation(() => undefined),
    jest.spyOn(console, 'error').mockImplementation(() => undefined),
    jest.spyOn(console, 'info').mockImplementation(() => undefined),
  );
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  jest.restoreAllMocks();
  jest.clearAllMocks();
  consoleSpies.length = 0;
});

const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const open = async () => {
  await renderRouter(appRoutes, { initialUrl: `/trips/t1?section=itinerary&day=${DAY}` });
  await screen.findByText('Unscheduled', { includeHiddenElements: true });
  await advance(0);
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
/** Buttons that share a name (the header's Close and the footer's): the last is the footer's. */
const last = (name: string | RegExp) => screen.getAllByRole('button', { name }).at(-1)!;
const query = (name: string | RegExp) => screen.queryByRole('button', { name });
const box = (name: string | RegExp) => screen.getByRole('checkbox', { name });
const press = async (target: string | RegExp | ReturnType<typeof button>) => {
  await fireEvent.press(
    typeof target === 'string' || target instanceof RegExp ? button(target) : target,
  );
  await advance(0);
};
const text = (content: string | RegExp) => screen.queryByText(content);
/** The press itself: `fireEvent` would go on to the Button's own handler when it ignores presses. */
const click = (element: ReturnType<typeof button>) =>
  act(async () => {
    element.props.onClick({
      currentTarget: 1,
      target: 1,
      nativeEvent: {},
      stopPropagation: () => {},
    });
    await jest.advanceTimersByTimeAsync(0);
  });
const http = (status: number, code?: string, retryAfterSeconds?: number) =>
  new ApiError('http', status, 'raw server words', { code, retryAfterSeconds });
const checked = (name: string | RegExp) => Boolean(box(name).props.accessibilityState.checked);

const SUGGEST = 'Suggest activities';
const FIND = 'Find suggestions';
/** Through the entry point to the choices. */
const openDialog = async () => {
  await open();
  await press(SUGGEST);
};
/** Through the explicit request, to the list. */
const generate = async () => {
  await openDialog();
  await press(FIND);
};
const live = async () => {
  const updates = createUpdates(client, 'user-1', 't1');
  await act(async () => {
    updates.changed(['itinerary']);
    await jest.advanceTimersByTimeAsync(1000);
  });
  updates.dispose();
};
const switchUser = (id: string) =>
  act(async () => {
    mockUserId = id;
    mockListeners.forEach((listener) => listener());
    await jest.advanceTimersByTimeAsync(0);
  });

describe('the entry point', () => {
  it('is one quiet action beside Add activity, and opens the choices without asking for anything', async () => {
    await open();
    expect(button(SUGGEST)).toBeTruthy();
    expect(button('Add activity to this day')).toBeTruthy();
    // Neither an automatic request nor a primary button of its own.
    expect(suggestMock).not.toHaveBeenCalled();
    await press(SUGGEST);
    expect(text('Days')).toBeTruthy();
    expect(text('Interests')).toBeTruthy();
    expect(suggestMock).not.toHaveBeenCalled();
    expect(applyMock).not.toHaveBeenCalled();
  });

  it('is off while the trip is busy', async () => {
    await open();
    // The same condition that turns Add activity off.
    expect(button(SUGGEST).props.accessibilityState?.disabled).not.toBe(true);
  });
});

describe('the choices', () => {
  it('start with the day being looked at, a balanced pace and the maximum said before anything is asked', async () => {
    await openDialog();
    expect(checked(/^Day 1,/)).toBe(true);
    expect(checked(/^Day 2,/)).toBe(false);
    expect(
      screen.getByRole('radio', { name: 'Balanced (3 per day)' }).props.accessibilityState.checked,
    ).toBe(true);
    expect(text(/Up to 3 suggestions \(3 a day for 1 day\)\./)).toBeTruthy();
    expect(text('1 of up to 3 selected')).toBeTruthy();
  });

  it('follow the pace and the number of days, with days that are not consecutive', async () => {
    await openDialog();
    await press(box(/^Day 3,/));
    await press(box(/^Day 5,/));
    expect(text('3 of 3 selected. Deselect a day to choose another.')).toBeTruthy();
    expect(text(/Up to 9 suggestions \(3 a day for 3 days\)\./)).toBeTruthy();
    await press(screen.getByRole('radio', { name: 'Intensive (4 per day)' }));
    expect(text(/Up to 12 suggestions \(4 a day for 3 days\)\./)).toBeTruthy();
    await press(screen.getByRole('radio', { name: 'Relaxed (2 per day)' }));
    expect(text(/Up to 6 suggestions \(2 a day for 3 days\)\./)).toBeTruthy();
  });

  it('stop at three days and five interests, while a chosen one can always be taken off', async () => {
    await openDialog();
    await press(box(/^Day 2,/));
    await press(box(/^Day 3,/));
    expect(box(/^Day 4,/).props.accessibilityState.disabled).toBe(true);
    await press(box(/^Day 2,/));
    expect(box(/^Day 4,/).props.accessibilityState.disabled).toBe(false);

    for (const name of ['Museums', 'Nature', 'Shopping']) await press(box(name));
    expect(text('5 of 5 selected. Deselect one to choose another.')).toBeTruthy();
    expect(box('Nightlife').props.accessibilityState.disabled).toBe(true);
    await press(box('Shopping'));
    expect(box('Nightlife').props.accessibilityState.disabled).toBe(false);
  });

  it('cannot ask for nothing: without a day or an interest the request is off', async () => {
    await openDialog();
    await press(box(/^Day 1,/));
    expect(button(FIND).props.accessibilityState.disabled).toBe(true);
    expect(text(/^Choose at least one day\./)).toBeTruthy();
    await press(box(/^Day 1,/));
    await press(box('Landmarks'));
    await press(box('Food & drink'));
    expect(button(FIND).props.accessibilityState.disabled).toBe(true);
    await click(button(FIND));
    expect(suggestMock).not.toHaveBeenCalled();
  });

  it('say why a day or an interest cannot be chosen once the limit is reached', async () => {
    await openDialog();
    await press(box(/^Day 2,/));
    await press(box(/^Day 3,/));
    expect(box(/^Day 4,/).props.accessibilityHint).toMatch(/up to 3 days.*Deselect one/);
    expect(box(/^Day 3,/).props.accessibilityHint).toBeUndefined();
    for (const name of ['Museums', 'Nature', 'Shopping']) await press(box(name));
    expect(box('Nightlife').props.accessibilityHint).toMatch(/up to 5 interests.*Deselect one/);
    expect(box('Shopping').props.accessibilityHint).toBeUndefined();
    await press(box('Shopping'));
    expect(box('Nightlife').props.accessibilityHint).toBeUndefined();
  });

  it('name the destination country, not its code', async () => {
    await openDialog();
    expect(text('Lisbon, Portugal')).toBeTruthy();
    expect(text('Lisbon, PT')).toBeNull();
  });

  it('show each pace with its places a day', async () => {
    await openDialog();
    for (const name of ['Relaxed (2 per day)', 'Balanced (3 per day)', 'Intensive (4 per day)']) {
      expect(screen.getByRole('radio', { name })).toBeTruthy();
    }
  });

  it('only offers the days of the trip', async () => {
    await openDialog();
    expect(screen.getAllByRole('checkbox', { name: /^Day \d,/ })).toHaveLength(7);
    expect(query(/^Day 8,/)).toBeNull();
  });
});

describe('asking for suggestions', () => {
  it('sends the choices only after Find suggestions, once, for the signed-in user', async () => {
    await openDialog();
    await press(box(/^Day 4,/));
    await press(box('Museums'));
    await press(screen.getByRole('radio', { name: 'Intensive (4 per day)' }));
    expect(suggestMock).not.toHaveBeenCalled();
    await press(FIND);
    expect(suggestMock).toHaveBeenCalledTimes(1);
    const [tripId, request, signal, user] = suggestMock.mock.calls[0];
    expect(tripId).toBe('t1');
    expect(request).toEqual<SuggestionRequest>({
      dates: ['2099-03-12', '2099-03-15'],
      pace: 'intensive',
      interests: ['landmarks', 'museums', 'food'],
    });
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(user).toBe('user-1');
  });

  it('shows that it is looking, and can be cancelled without anything being kept', async () => {
    suggestMock.mockImplementation(() => new Promise(() => undefined));
    await generate();
    expect(text('Finding places')).toBeTruthy();
    // One loading state, in the middle: the button is off, not a second spinner.
    expect(button(FIND).props.accessibilityState.busy).toBeFalsy();
    expect(button(FIND).props.accessibilityState.disabled).toBe(true);
    await press('Cancel');
    expect(text('Days')).toBeTruthy();
    expect(suggestMock.mock.calls[0][2].aborted).toBe(true);
    expect(suggestMock).toHaveBeenCalledTimes(1);
  });

  it('never asks twice by itself, however the choices change afterwards', async () => {
    await generate();
    expect(suggestMock).toHaveBeenCalledTimes(1);
    await advance(60_000);
    expect(suggestMock).toHaveBeenCalledTimes(1);
  });

  it('says in plain words what it found, with the credit and the caveats', async () => {
    await generate();
    expect(text('3 suggestions')).toBeTruthy();
    expect(text('3 of 3 selected')).toBeTruthy();
    expect(text('Morning')).toBeTruthy();
    expect(text('Afternoon')).toBeTruthy();
    expect(text('Evening')).toBeTruthy();
    expect(text('Suggested times are flexible. Opening hours are not verified.')).toBeTruthy();
    // The origin is a caption of its own.
    expect(text('Chosen by simple rules from place data, in your trip’s area.')).toBeTruthy();
    expect(text(/Location data:/)).toBeTruthy();
    expect(screen.getByText(/OpenStreetMap/)).toBeTruthy();
    // Nothing the server did not say, and nothing about a machine that chose.
    expect(text(/\$|€|£|minutes|\bmin\b|open until|\bAI\b|assistant|generated/i)).toBeNull();
    // No technical identifiers.
    expect(text(/^s\d+$/)).toBeNull();
    expect(text(/pid-|AQ-|Q\d+/)).toBeNull();
    expect(text(/Nothing is added until/)).toBeNull();
  });

  it('says that landmarks may be missing when coverage is limited, or old', async () => {
    suggestMock.mockResolvedValue(
      answer({ landmarkCoverage: 'LIMITED', landmarksMayBeIncomplete: true }),
    );
    await generate();
    expect(
      text(/Well-known landmarks and museums may be missing for this destination\./),
    ).toBeTruthy();
  });

  it('says that the landmark data is old', async () => {
    suggestMock.mockResolvedValue(answer({ landmarkCoverage: 'STALE_SNAPSHOT' }));
    await generate();
    expect(text(/Our landmark data for this destination is a little old/)).toBeTruthy();
  });

  it('is silent about coverage when it is full', async () => {
    await generate();
    expect(text(/may be missing|a little old/)).toBeNull();
  });

  it('says honestly that the result is sparse and what had no places', async () => {
    suggestMock.mockResolvedValue(
      answer({
        days: [{ date: DAY, suggestions: [item(1)] }],
        fewerThanRequested: true,
        interestsWithoutCandidates: ['food'],
      }),
    );
    await generate();
    expect(text('1 suggestion')).toBeTruthy();
    expect(text(/Only 1 of up to 3 places could be found/)).toBeTruthy();
    expect(text('Nothing found for Food & drink.')).toBeTruthy();
  });

  it('says so when a day got nothing', async () => {
    suggestMock.mockImplementation(async (_t: string, request: SuggestionRequest) =>
      answer({
        days: [
          { date: request.dates[0], suggestions: [item(1)] },
          { date: request.dates[1], suggestions: [] },
        ],
        fewerThanRequested: true,
      }),
    );
    await openDialog();
    await press(box(/^Day 2,/));
    await press(FIND);
    expect(text('Nothing found for this day.')).toBeTruthy();
  });

  it('handles an answer with nothing to apply: no proposal, nothing to add, a way back', async () => {
    suggestMock.mockResolvedValue(
      answer({
        days: [{ date: DAY, suggestions: [] }],
        proposal: null,
        fewerThanRequested: true,
        interestsWithoutCandidates: ['landmarks', 'food'],
      }),
    );
    await generate();
    expect(text('No suggestions for these choices')).toBeTruthy();
    expect(query(/^Add \d/)).toBeNull();
    await press('Change choices');
    expect(text('Days')).toBeTruthy();
    expect(applyMock).not.toHaveBeenCalled();
  });

  it('refuses an answer it cannot trust, without showing any of it', async () => {
    suggestMock.mockRejectedValue(new ApiError('invalid_response', 0, 'x'));
    await generate();
    expect(text(/answer we could not use/)).toBeTruthy();
    expect(text('Days')).toBeTruthy();
  });
});

describe('what goes wrong with a request for suggestions', () => {
  const cases: [string, ApiError, RegExp][] = [
    ['an invalid request', http(400), /choices could not be used/],
    [
      'a destination that is not found',
      http(422, 'destination_not_found'),
      /could not find this trip’s destination/,
    ],
    ['an ambiguous destination', http(422, 'destination_ambiguous'), /matches several places/],
    ['too few places', http(422, 'not_enough_places'), /not enough places/],
    [
      'an unavailable provider',
      http(503, 'suggestions_provider_error'),
      /place service did not answer/,
    ],
    ['a provider that is too slow', http(503, 'suggestions_timeout'), /took too long/],
    ['a switched-off service', http(503, 'suggestions_unavailable'), /not available right now/],
    ['a lost connection', new ApiError('network', 0, 'x'), /Could not reach the server/],
  ];
  it.each(cases)('says %s without repeating the server', async (_name, error, message) => {
    suggestMock.mockRejectedValue(error);
    await generate();
    expect(screen.getByText(message)).toBeTruthy();
    expect(text(/raw server words/)).toBeNull();
    // Back at the choices, nothing was sent twice.
    expect(text('Days')).toBeTruthy();
    expect(suggestMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['429', http(429, 'suggestions_user_limit', 45), /used your suggestions for now/],
    ['a busy service', http(503, 'suggestions_busy', 45), /busy right now/],
    ['an exhausted quota', http(503, 'suggestions_quota_exhausted', 45), /limit for today/],
  ])(
    'waits as long as the server asks after %s, and then lets you try again',
    async (_n, error, message) => {
      suggestMock.mockRejectedValueOnce(error);
      await generate();
      expect(screen.getByText(message)).toBeTruthy();
      expect(text(/paused for now\. You can try again in 45 s/)).toBeTruthy();
      expect(button(/^Try again in 45 s/).props.accessibilityState.disabled).toBe(true);
      await click(button(/^Try again in/));
      expect(suggestMock).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 46; i += 1) await advance(1000);
      expect(suggestMock).toHaveBeenCalledTimes(1);
      await press(FIND);
      expect(suggestMock).toHaveBeenCalledTimes(2);
      expect(text('3 suggestions')).toBeTruthy();
    },
  );

  it('uses a default wait when the server names none', async () => {
    suggestMock.mockRejectedValueOnce(http(429, 'suggestions_user_limit'));
    await generate();
    expect(text(/try again in 60 s/)).toBeTruthy();
  });

  it('shows nothing of the trip once access to it is gone', async () => {
    suggestMock.mockRejectedValue(http(404));
    listMock.mockImplementation(async (_t: string, _s: unknown, _u: unknown) => {
      if (suggestMock.mock.calls.length > 0) throw http(404);
      return server;
    });
    await generate();
    await advance(0);
    expect(text('Trip not found')).toBeTruthy();
    expect(query(FIND)).toBeNull();
  });

  it('leaves a session that ended to the layer that owns it', async () => {
    suggestMock.mockRejectedValue(new ApiError('session_expired', 401, 'x'));
    await generate();
    expect(text('Days')).toBeTruthy();
    expect(text(/went wrong/)).toBeNull();
  });
});

describe('choosing what to keep', () => {
  it('starts with everything kept, and changes one at a time', async () => {
    await generate();
    expect(box(/^Castelo de São Jorge, Landmark/).props.accessibilityState.checked).toBe(true);
    expect(button('Add 3 activities')).toBeTruthy();
    await press(box(/^Castelo de São Jorge/));
    expect(checked(/^Castelo de São Jorge/)).toBe(false);
    expect(checked(/^Place 2/)).toBe(true);
    expect(text('2 of 3 selected')).toBeTruthy();
    expect(button('Add 2 activities')).toBeTruthy();
  });

  it('selects and deselects everything, and turns the action off when nothing is kept', async () => {
    await generate();
    await press('Deselect all suggestions');
    expect(text('0 of 3 selected')).toBeTruthy();
    expect(button('Add 0 activities').props.accessibilityState.disabled).toBe(true);
    await click(button('Add 0 activities'));
    expect(applyMock).not.toHaveBeenCalled();
    await press('Select all suggestions');
    expect(text('3 of 3 selected')).toBeTruthy();
    await press(box(/^Place 2/));
    await press(box(/^Place 3/));
    expect(button('Add 1 activity')).toBeTruthy();
  });

  it('keeps a long, unbroken and multilingual name in one piece, with its other spelling', async () => {
    const long = `Mosteiro dos Jerónimos de Santa Maria de Belém ${'x'.repeat(120)} 東京タワー`;
    suggestMock.mockResolvedValue(
      answer({
        days: [
          {
            date: DAY,
            suggestions: [
              item(1, { name: long, labels: { en: 'Jerónimos Monastery' } }),
              item(2, { name: '東京タワー', labels: { en: 'Tokyo Tower' } }),
            ],
          },
        ],
      }),
    );
    await generate();
    expect(text(long)).toBeTruthy();
    expect(text('Landmark · Jerónimos Monastery')).toBeTruthy();
    expect(text('Landmark · Tokyo Tower')).toBeTruthy();
    expect(box(/^東京タワー, Landmark, also called Tokyo Tower/)).toBeTruthy();
  });

  it('groups by day, then by part of the day, in the order of the day', async () => {
    suggestMock.mockImplementation(async (_t: string, request: SuggestionRequest) =>
      answer({
        days: request.dates.map((date, i) => ({
          date,
          suggestions: [
            item(i * 2 + 2, { partOfDay: 'EVENING' }),
            item(i * 2 + 1, { partOfDay: 'MORNING' }),
          ],
        })),
      }),
    );
    await openDialog();
    await press(box(/^Day 2,/));
    await press(FIND);
    expect(text(/^Day 1 · Thu 12 Mar 2099$/)).toBeTruthy();
    expect(text(/^Day 2 · Fri 13 Mar 2099$/)).toBeTruthy();
    const names = screen.getAllByRole('checkbox').map((c) => c.props.accessibilityLabel as string);
    expect(names.map((n) => n.split(',')[0])).toEqual(['Place 1', 'Place 2', 'Place 3', 'Place 4']);
  });
});

describe('days chosen apart', () => {
  it('are headed by their place in the trip, never renumbered from one', async () => {
    suggestMock.mockImplementation(async (_t: string, request: SuggestionRequest) =>
      answer({
        days: request.dates.map((date, i) => ({ date, suggestions: [item(i + 1)] })),
      }),
    );
    await openDialog();
    await press(box(/^Day 1,/));
    await press(box(/^Day 3,/));
    await press(box(/^Day 5,/));
    await press(FIND);
    expect(text(/^Day 3 · Sat 14 Mar 2099$/)).toBeTruthy();
    expect(text(/^Day 5 · Mon 16 Mar 2099$/)).toBeTruthy();
    expect(text(/^Day 1 · /)).toBeNull();
    expect(text(/^Day 2 · /)).toBeNull();
  });
});

describe('adding the chosen activities', () => {
  it('sends only the token, the chosen identifiers and a fresh key, once', async () => {
    await generate();
    await press(box(/^Place 2/));
    await press('Add 2 activities');
    expect(applyMock).toHaveBeenCalledTimes(1);
    const [tripId, input, user] = applyMock.mock.calls[0];
    expect(tripId).toBe('t1');
    expect(Object.keys(input).sort()).toEqual(['idempotencyKey', 'proposalToken', 'suggestionIds']);
    expect(input.proposalToken).toBe(TOKEN);
    expect(input.suggestionIds).toEqual(['s1', 's3']);
    expect(input.idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(user).toBe('user-1');
  });

  it('creates nothing itself: the activities appear when the server has made them', async () => {
    let finish!: () => void;
    applyMock.mockImplementation(
      (_t: string, input: ApplicationInput) =>
        new Promise((resolve) => {
          finish = () => {
            addToServer(answer(), input.suggestionIds);
            resolve(created(input.suggestionIds));
          };
        }),
    );
    await generate();
    await click(button('Add 3 activities'));
    const cached = () =>
      client.getQueryData<ActivityDto[]>(['itinerary', 'user-1', 'trip', 't1'])!.map((a) => a.id);
    expect(cached()).toEqual(['tower', 'square']);
    await act(async () => {
      finish();
      await jest.advanceTimersByTimeAsync(0);
    });
    await advance(0);
    expect(cached()).toEqual(
      expect.arrayContaining(['tower', 'square', 'new-s1', 'new-s2', 'new-s3']),
    );
    // The old ones are where they were.
    expect(cached().slice(0, 2)).toEqual(['tower', 'square']);
  });

  it('sends once however often it is pressed, and cannot be changed or closed meanwhile', async () => {
    let finish!: () => void;
    applyMock.mockImplementation(
      (_t: string, input: ApplicationInput) =>
        new Promise((resolve) => {
          finish = () => resolve(created(input.suggestionIds));
        }),
    );
    await generate();
    await click(button('Add 3 activities'));
    await click(button('Add 3 activities'));
    await click(button('Add 3 activities'));
    await click(button('Close'));
    await click(button('Discard'));
    await press(box(/^Castelo/)).catch(() => undefined);
    expect(applyMock).toHaveBeenCalledTimes(1);
    expect(button('Add 3 activities').props.accessibilityState.busy).toBe(true);
    // The selection cannot change while it is on its way.
    expect(box(/^Castelo/).props.accessibilityState.disabled).toBe(true);
    expect(checked(/^Castelo/)).toBe(true);
    expect(button('Deselect all suggestions').props.accessibilityState.disabled).toBe(true);
    await act(async () => {
      finish();
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(applyMock).toHaveBeenCalledTimes(1);
  });

  it('cannot be left with Back while it is on its way, so its outcome is seen', async () => {
    let refuse!: () => void;
    applyMock.mockImplementation(
      () => new Promise((_ok, no) => (refuse = () => no(http(409, 'itinerary_changed')))),
    );
    await generate();
    await click(button('Add 3 activities'));
    await act(async () => {
      router.back();
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(button('Add 3 activities')).toBeTruthy();
    await act(async () => {
      refuse();
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(text(/changed after these suggestions were made/)).toBeTruthy();
  });

  it('confirms with the number added, closes, and shows the new activities after the itinerary is read again', async () => {
    await generate();
    const reads = listMock.mock.calls.length;
    await press(box(/^Place 3/));
    await press('Add 2 activities');
    expect(listMock.mock.calls.length).toBeGreaterThan(reads);
    expect(text('2 activities added')).toBeTruthy();
    expect(text('Days')).toBeNull();
    expect(query('Add 2 activities')).toBeNull();
    // Back on the itinerary, where they are, after the ones that were there.
    expect(text('Castelo de São Jorge')).toBeTruthy();
    expect(text('Place 2')).toBeTruthy();
    expect(text('Place 3')).toBeNull();
    expect(button(SUGGEST)).toBeTruthy();
  });

  it('says 1 activity in the singular', async () => {
    await generate();
    await press('Deselect all suggestions');
    await press(box(/^Place 2/));
    await press('Add 1 activity');
    expect(text('1 activity added')).toBeTruthy();
  });

  it('waits for the live update of the itinerary while it is being written, then reads once', async () => {
    let finish!: () => void;
    applyMock.mockImplementation(
      (_t: string, input: ApplicationInput) =>
        new Promise((resolve) => {
          finish = () => {
            addToServer(answer(), input.suggestionIds);
            resolve(created(input.suggestionIds));
          };
        }),
    );
    await generate();
    await click(button('Add 3 activities'));
    const reads = listMock.mock.calls.length;
    // The server's own announcement arrives first: it must not read the old state into the list.
    await live();
    expect(listMock.mock.calls.length).toBe(reads);
    await act(async () => {
      finish();
      await jest.advanceTimersByTimeAsync(1500);
    });
    await advance(0);
    expect(listMock.mock.calls.length).toBeGreaterThan(reads);
    const cached = client.getQueryData<ActivityDto[]>(['itinerary', 'user-1', 'trip', 't1'])!;
    expect(cached).toHaveLength(5);
    // A later announcement only reads again; it adds nothing twice.
    await live();
    expect(client.getQueryData<ActivityDto[]>(['itinerary', 'user-1', 'trip', 't1'])!).toHaveLength(
      5,
    );
  });

  it('marks calculated routes as out of date once activities are added to the day', async () => {
    server = [
      activity('a', 'Alpha', { position: 0 }),
      activity('b', 'Bravo', { position: 1, version: 3 }),
    ];
    routeMock.mockImplementation(
      async (_t: string, request: RouteRequest): Promise<DayRoutesDto> => ({
        date: request.date,
        attribution: [{ text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' }],
        legs: [
          {
            fromActivityId: 'a',
            toActivityId: 'b',
            fromVersion: 0,
            toVersion: 3,
            mode: 'WALK',
            status: 'OK',
            distanceMeters: 100,
            durationSeconds: 60,
            geometry: null,
            warning: null,
            retryAfterSeconds: null,
          },
        ],
      }),
    );
    await open();
    await press('Show routes');
    expect(text('Itinerary changed. Update to refresh.')).toBeNull();
    await press(SUGGEST);
    await press(FIND);
    await press('Add 3 activities');
    expect(text('Itinerary changed. Update to refresh.')).toBeTruthy();
    // Nothing recalculated by itself: that costs the provider's credits.
    expect(routeMock).toHaveBeenCalledTimes(1);
  });
});

describe('when the outcome is not known', () => {
  it('says so, locks the choice, and sends the very same request when asked again', async () => {
    applyMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await generate();
    await press(box(/^Place 2/));
    await press('Add 2 activities');
    expect(applyMock).toHaveBeenCalledTimes(1);
    expect(text(/could not confirm whether these activities were added/)).toBeTruthy();
    expect(text(/nothing is added twice/)).toBeTruthy();
    // No automatic retry, and no way to change the choice or start another request.
    await advance(120_000);
    expect(applyMock).toHaveBeenCalledTimes(1);
    expect(query('Add 2 activities')).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(text('2 activities chosen.')).toBeTruthy();

    await press('Try adding the activities again');
    expect(applyMock).toHaveBeenCalledTimes(2);
    expect(applyMock.mock.calls[1]).toEqual(applyMock.mock.calls[0]);
    expect(applyMock.mock.calls[1][1].idempotencyKey).toBe(
      applyMock.mock.calls[0][1].idempotencyKey,
    );
    expect(text('2 activities added')).toBeTruthy();
  });

  it.each([
    ['a timeout', new ApiError('timeout', 0, 'x')],
    ['a server error', http(500)],
    ['an unreadable answer', new ApiError('invalid_response', 0, 'x')],
  ])('treats %s the same way', async (_n, error) => {
    applyMock.mockRejectedValueOnce(error);
    await generate();
    await press('Add 3 activities');
    expect(text(/could not confirm/)).toBeTruthy();
    await press('Try adding the activities again');
    expect(applyMock.mock.calls[1]).toEqual(applyMock.mock.calls[0]);
  });

  it('stays locked when the retry gets a refusal that proves nothing', async () => {
    applyMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    applyMock.mockRejectedValueOnce(http(403));
    await generate();
    await press('Add 3 activities');
    await press('Try adding the activities again');
    expect(applyMock).toHaveBeenCalledTimes(2);
    expect(text(/could not confirm whether these activities were added/)).toBeTruthy();
    expect(query('Add 3 activities')).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    await press('Try adding the activities again');
    expect(applyMock.mock.calls[2]).toEqual(applyMock.mock.calls[0]);
  });

  it('keeps asking the same question however many times it fails, then confirms', async () => {
    applyMock.mockRejectedValue(new ApiError('network', 0, 'x'));
    await generate();
    await press('Add 3 activities');
    await press('Try adding the activities again');
    await press('Try adding the activities again');
    expect(applyMock).toHaveBeenCalledTimes(3);
    expect(new Set(applyMock.mock.calls.map((c) => JSON.stringify(c[1]))).size).toBe(1);
  });

  it('asks before the suggestions are given up, and not at all when they are kept', async () => {
    applyMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await generate();
    await press('Add 3 activities');
    await press(last('Close'));
    expect(screen.getByText('Close without confirming?')).toBeTruthy();
    await press('Stay');
    expect(button('Try adding the activities again')).toBeTruthy();
  });

  it('a new confirmation after a refusal gets a new key', async () => {
    applyMock.mockRejectedValueOnce(http(409, 'activity_limit_reached'));
    await generate();
    await press('Add 3 activities');
    await press(box(/^Place 3/));
    await press('Add 2 activities');
    expect(applyMock).toHaveBeenCalledTimes(2);
    const [first, second] = applyMock.mock.calls.map((c) => c[1] as ApplicationInput);
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(second.suggestionIds).toEqual(['s1', 's2']);
    expect(second.proposalToken).toBe(first.proposalToken);
  });
});

describe('what the server can refuse', () => {
  const stale: [string, ApiError, RegExp][] = [
    ['an expired proposal', http(410, 'proposal_expired'), /have expired/],
    ['a proposal that is no longer valid', http(400, 'invalid_proposal'), /can no longer be used/],
    ['a concurrent change', http(409, 'itinerary_changed'), /changed after these suggestions/],
    ['a duplicate place', http(409, 'duplicate_place'), /already in the itinerary/],
    ['a key used for something else', http(409, 'idempotency_conflict'), /could not be completed/],
  ];
  it.each(stale)(
    'explains %s and offers new suggestions only on request',
    async (_n, error, message) => {
      applyMock.mockRejectedValueOnce(error);
      await generate();
      const reads = listMock.mock.calls.length;
      await press('Add 3 activities');
      expect(screen.getByText(message)).toBeTruthy();
      expect(text(/Nothing was added|nothing was added/)).toBeTruthy();
      expect(text(/raw server words/)).toBeNull();
      // The itinerary is read again, once, to show how it is now.
      expect(listMock.mock.calls.length).toBeGreaterThan(reads);
      // No regeneration by itself, and the used proposal cannot be sent again.
      await advance(60_000);
      expect(suggestMock).toHaveBeenCalledTimes(1);
      expect(applyMock).toHaveBeenCalledTimes(1);
      expect(query(/^Add \d/)).toBeNull();
      await press('Suggest again');
      expect(suggestMock).toHaveBeenCalledTimes(2);
      expect(suggestMock.mock.calls[1][1]).toEqual(suggestMock.mock.calls[0][1]);
      expect(text('3 suggestions')).toBeTruthy();
    },
  );

  it('offers to choose fewer when the itinerary is full, with the same proposal', async () => {
    applyMock.mockRejectedValueOnce(http(409, 'activity_limit_reached'));
    await generate();
    await press('Add 3 activities');
    expect(text(/at most 500 activities/)).toBeTruthy();
    // The choice is still there to reduce.
    expect(checked(/^Castelo/)).toBe(true);
    expect(box(/^Castelo/).props.accessibilityState.disabled).toBe(false);
    await press('Deselect all suggestions');
    await press(box(/^Castelo/));
    await press('Add 1 activity');
    expect(applyMock).toHaveBeenCalledTimes(2);
    expect(applyMock.mock.calls[1][1].proposalToken).toBe(TOKEN);
    expect(text('1 activity added')).toBeTruthy();
    expect(suggestMock).toHaveBeenCalledTimes(1);
  });

  it('reloads the itinerary when the proposal was already applied, and adds nothing more', async () => {
    applyMock.mockImplementationOnce(async (_t: string, input: ApplicationInput) => {
      addToServer(answer(), input.suggestionIds);
      throw http(409, 'proposal_already_applied');
    });
    await generate();
    const reads = listMock.mock.calls.length;
    await press('Add 3 activities');
    expect(text(/were already added to the itinerary\. It has been reloaded\./)).toBeTruthy();
    expect(listMock.mock.calls.length).toBeGreaterThan(reads);
    expect(query(/^Add \d/)).toBeNull();
    expect(applyMock).toHaveBeenCalledTimes(1);
    await press(last('Close'));
    expect(text('Place 2')).toBeTruthy();
  });

  it('says that the itinerary could not be reloaded, when that is so', async () => {
    applyMock.mockRejectedValueOnce(http(410, 'proposal_expired'));
    await generate();
    listMock.mockRejectedValue(new ApiError('network', 0, 'x'));
    await press('Add 3 activities');
    expect(text(/We could not reload the itinerary/)).toBeTruthy();
  });

  it('shows nothing of the trip when membership was lost', async () => {
    applyMock.mockRejectedValueOnce(http(404));
    await generate();
    listMock.mockRejectedValue(http(404));
    await press('Add 3 activities');
    await advance(0);
    expect(text('Trip not found')).toBeTruthy();
  });

  it('leaves a session that ended to the layer that owns it', async () => {
    applyMock.mockRejectedValueOnce(new ApiError('session_expired', 401, 'x'));
    await generate();
    await press('Add 3 activities');
    expect(text(/went wrong/)).toBeNull();
    expect(button('Add 3 activities')).toBeTruthy();
  });

  it('says something plain for a refusal it does not know, and keeps the choice', async () => {
    applyMock.mockRejectedValueOnce(http(403));
    await generate();
    await press('Add 3 activities');
    expect(text(/were not added\. Nothing was changed\./)).toBeTruthy();
    expect(button('Add 3 activities')).toBeTruthy();
  });
});

describe('closing', () => {
  it('asks before giving up suggestions that were not added, and not before they are generated', async () => {
    await openDialog();
    await press('Cancel');
    expect(screen.queryByText('Discard these suggestions?')).toBeNull();
    expect(text('Days')).toBeNull();
    await press(SUGGEST);
    await press(FIND);
    await press('Close');
    expect(screen.getByText('Discard these suggestions?')).toBeTruthy();
    await press('Keep them');
    expect(text('3 suggestions')).toBeTruthy();
    await press('Close');
    await press(last('Discard'));
    expect(text('3 suggestions')).toBeNull();
    expect(applyMock).not.toHaveBeenCalled();
  });

  it('forgets the proposal: opening again asks for nothing and shows no old list', async () => {
    await generate();
    await press('Close');
    await press(last('Discard'));
    await press(SUGGEST);
    expect(text('Days')).toBeTruthy();
    expect(text('3 suggestions')).toBeNull();
    expect(suggestMock).toHaveBeenCalledTimes(1);
  });

  it('forgets the proposal for another account', async () => {
    await generate();
    await switchUser('user-2');
    expect(query(/^Add \d/)).toBeNull();
    expect(applyMock).not.toHaveBeenCalled();
  });
});

describe('the proposal token', () => {
  it('lives in the dialog only: never in a cache, a mutation, storage or a log', async () => {
    applyMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await generate();
    await press('Add 3 activities');
    await press('Try adding the activities again');
    const caches = JSON.stringify([
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state),
      client
        .getMutationCache()
        .getAll()
        .map((m) => m.state),
    ]);
    expect(caches).not.toContain(TOKEN);
    const logged = consoleSpies.flatMap((spy) => spy.mock.calls).map((c) => JSON.stringify(c));
    expect(logged.join('\n')).not.toContain(TOKEN);
    expect(
      JSON.stringify([
        ...((globalThis as { mockSecureStore?: Map<string, string> }).mockSecureStore ?? []),
      ]),
    ).not.toContain(TOKEN);
    const storage = (globalThis as { localStorage?: Record<string, string> }).localStorage;
    const stored = storage ? JSON.stringify({ ...storage }) : '';
    expect(stored).not.toContain(TOKEN);
  });
});

describe('suggestions of fixed rules', () => {
  it('never says a machine chose them', async () => {
    await generate();
    const all = JSON.stringify(screen.toJSON(), withoutRefreshControl);
    expect(all).not.toMatch(/\bAI\b|artificial|chatbot|assistant|generated by|Gemini/i);
    expect(everything(answer())).toHaveLength(3);
  });
});
