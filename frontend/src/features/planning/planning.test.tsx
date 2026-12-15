import { focusManager, onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { router } from 'expo-router';
import { cleanup, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { act } from 'react';
import { Text } from 'react-native';

import { listActivities, reorderActivities, type ActivityDto } from '@/api/activities';
import { listBookings, type BookingDto } from '@/api/bookings';
import { ApiError } from '@/api/client';
import { applyDayOrder, suggestDayOrder, type DayOrderSuggestionDto } from '@/api/dayOrder';
import { getInsights, type InsightDto, type InsightsDto } from '@/api/insights';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { calculateRoutes, type DayRoutesDto, type RouteRequest } from '@/api/routes';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import OptimizeDayRoute from '@/app/(tabs)/trips/[id]/activities/optimize';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';
import { purgeTrip } from '@/features/realtime/purge';
import { createUpdates } from '@/features/realtime/updates';

import { CHANGED_MESSAGE, IN_PLACE_MESSAGE, REJECTED_MESSAGE } from './OptimizeDayScreen';
import { insightKeys } from './planningCache';

/**
 * Insights and day-order optimization in the Itinerary tab: real expo-router, trip stack, details
 * page and dialog. Only the network (api/*), the session and the map renderer are stand-ins.
 */

let mockUserId = 'user-1';
const mockListeners = new Set<() => void>();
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
  updateActivity: jest.fn(),
  reorderActivities: jest.fn(),
}));
jest.mock('@/api/bookings', () => ({
  ...jest.requireActual('@/api/bookings'),
  listBookings: jest.fn(),
}));
jest.mock('@/api/routes', () => ({
  ...jest.requireActual('@/api/routes'),
  calculateRoutes: jest.fn(),
}));
jest.mock('@/api/insights', () => ({
  ...jest.requireActual('@/api/insights'),
  getInsights: jest.fn(),
}));
jest.mock('@/api/dayOrder', () => ({
  ...jest.requireActual('@/api/dayOrder'),
  suggestDayOrder: jest.fn(),
  applyDayOrder: jest.fn(),
}));

const listMock = listActivities as jest.Mock;
const reorderMock = reorderActivities as jest.Mock;
const bookingsMock = listBookings as jest.Mock;
const insightsMock = getInsights as jest.Mock;
const suggestMock = suggestDayOrder as jest.Mock;
const applyMock = applyDayOrder as jest.Mock;
const routeMock = calculateRoutes as jest.Mock;
const getTripMock = getTrip as jest.Mock;

const DAY = '2099-03-12';
const trip: TripDto = {
  id: 't1',
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: DAY,
  endDate: '2099-03-15',
  description: null,
  ownerId: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  role: 'OWNER',
  memberCount: 2,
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
  place: {
    latitude: 38.7,
    longitude: -9.14,
    source: 'GEOAPIFY',
    placeId: null,
    attribution: null,
  },
  status: 'PLANNED',
  position: 0,
  version: 0,
  createdBy: { userId: 'user-1', displayName: 'Ana' },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});
const breakfast = activity('breakfast', 'Breakfast', { startTime: '09:00', endTime: '10:00' });
const tower = activity('tower', 'Tower', { position: 0 });
const square = activity('square', 'Square', { position: 1, version: 2 });
const done = activity('done', 'Done already', { position: 2, status: 'COMPLETED' });
const monastery = activity('monastery', 'Monastery', { position: 3 });
const sintra = activity('sintra', 'Sintra', { date: '2099-03-13', startTime: '10:00' });
const initial = [breakfast, tower, square, done, monastery, sintra];

let server: ActivityDto[] = initial;
const onServer = (id: string, patch: Partial<ActivityDto>) => {
  server = server.map((a) => (a.id === id ? { ...a, ...patch, version: a.version + 1 } : a));
};

const booking = {
  id: 'hotel',
  category: 'ACCOMMODATION',
  status: 'CANCELLED',
  title: 'Hotel Alfama',
  startDate: DAY,
  endDate: DAY,
} as unknown as BookingDto;

const insight = (
  code: InsightDto['code'],
  over: Partial<Record<keyof InsightDto, unknown>> = {},
): InsightDto =>
  ({
    code,
    severity: ['NIGHTS_WITHOUT_ACCOMMODATION', 'EMPTY_DAYS'].includes(code) ? 'INFO' : 'WARNING',
    date: null,
    dates: [],
    activityIds: [],
    bookingIds: [],
    details: null,
    ...over,
  }) as InsightDto;

const budget = insight('BUDGET_EXCEEDED', {
  details: { currency: 'EUR', budgetMinor: 50000, spentMinor: 62000, overByMinor: 12000 },
});
const cancelled = insight('CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY', {
  date: DAY,
  activityIds: ['tower'],
  bookingIds: ['hotel'],
});
const emptyDays = insight('EMPTY_DAYS', { dates: ['2099-03-14', '2099-03-15'] });
const nights = insight('NIGHTS_WITHOUT_ACCOMMODATION', { dates: [DAY] });
const otherDay = insight('ACTIVITIES_WITHOUT_LOCATION', {
  severity: 'INFO',
  date: '2099-03-13',
  activityIds: ['sintra'],
});
const overlap = insight('OVERLAPPING_ACTIVITIES', {
  date: DAY,
  activityIds: ['breakfast', 'tower'],
  details: {
    firstEndsAt: `${DAY}T10:00:00`,
    secondStartsAt: `${DAY}T09:30:00`,
    overlapMinutes: 30,
  },
});

const answer = (insights: InsightDto[], total = insights.length): InsightsDto => ({
  insights,
  total,
  truncated: total > insights.length,
});

const snapshot = () =>
  [breakfast, tower, square, done, monastery].map((a) => ({
    activityId: a.id,
    version: a.version,
  }));
const CURRENT = ['tower', 'square', 'done', 'monastery'];
const PROPOSED = ['square', 'monastery', 'done', 'tower'];
const suggestion = (over: Partial<DayOrderSuggestionDto> = {}): DayOrderSuggestionDto => ({
  date: DAY,
  status: 'SUGGESTED',
  reason: null,
  blockingActivityIds: [],
  anchorActivityId: 'breakfast',
  method: 'EXACT',
  currentIds: CURRENT,
  proposedIds: PROPOSED,
  currentMeters: 6300,
  proposedMeters: 3900,
  savedMeters: 2400,
  savedPercent: 38.1,
  distanceBasis: 'STRAIGHT_LINE',
  excluded: [
    { activityId: 'breakfast', reason: 'TIMED' },
    { activityId: 'done', reason: 'COMPLETED' },
  ],
  snapshot: snapshot(),
  ...over,
});
const none = (over: Partial<DayOrderSuggestionDto>) =>
  suggestion({ proposedIds: CURRENT, ...over });
const blocked = (
  reason: DayOrderSuggestionDto['reason'],
  blockingActivityIds: string[] = [],
): DayOrderSuggestionDto =>
  none({
    status: 'NOT_APPLICABLE',
    reason,
    blockingActivityIds,
    method: null,
    currentMeters: null,
    proposedMeters: null,
    savedMeters: null,
    savedPercent: null,
  });

/** What the server does when it applies: positions only. */
const reorderServer = (ids: string[]) => {
  server = server.map((a) => (ids.includes(a.id) ? { ...a, position: ids.indexOf(a.id) } : a));
};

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
  '(tabs)/trips/[id]/activities/optimize': OptimizeDayRoute,
  '(tabs)/trips/[id]/activities/[activityId]': Stub,
};

beforeEach(() => {
  (listTrips as jest.Mock).mockReset().mockResolvedValue([trip]);
  [
    listMock,
    reorderMock,
    bookingsMock,
    insightsMock,
    suggestMock,
    applyMock,
    routeMock,
    getTripMock,
  ].forEach((m) => m.mockReset());
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  mockUserId = 'user-1';
  server = initial;
  getTripMock.mockResolvedValue(trip);
  listMock.mockImplementation(async () => server);
  bookingsMock.mockResolvedValue([booking]);
  insightsMock.mockResolvedValue(answer([]));
  suggestMock.mockImplementation(async () => suggestion());
  applyMock.mockImplementation(async (_trip, input: { activityIds: string[] }) => {
    reorderServer(input.activityIds);
    return 'APPLIED';
  });
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  jest.restoreAllMocks();
  jest.clearAllMocks();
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
const query = (name: string | RegExp) => screen.queryByRole('button', { name });
const press = async (name: string | RegExp) => {
  await fireEvent.press(button(name));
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
const toggle = () => press(/^Insights\./);
const http = (status: number, code?: string, retryAfterSeconds?: number) =>
  new ApiError('http', status, 'x', { code, retryAfterSeconds });
const OPTIMIZE = 'Optimize the order of this day';
/** Through the entry point and the explicit request. */
const suggest = async () => {
  await press(OPTIMIZE);
  await press('Suggest order');
};
const order = (label: string) => {
  const list = screen.getByLabelText(label);
  return JSON.stringify(list)
    .match(/"accessibilityLabel":"\d+\. [^"]+"/g)!
    .map((s) => s.replace(/^.*?:"\d+\. /, '').replace(/"$/, ''));
};
const switchUser = (id: string) =>
  act(async () => {
    mockUserId = id;
    mockListeners.forEach((listener) => listener());
    await jest.advanceTimersByTimeAsync(0);
  });
/** A live update, as the trip's event stream turns one into reads. */
const live = async (area: 'trip' | 'finance' | 'bookings' | 'itinerary') => {
  const updates = createUpdates(client, 'user-1', 't1');
  await act(async () => {
    updates.changed([area]);
    await jest.advanceTimersByTimeAsync(1000);
  });
  updates.dispose();
};

describe('insights', () => {
  it('says quietly that there is nothing to say, in the toolbar row it shares', async () => {
    await open();
    expect(insightsMock).toHaveBeenCalledTimes(1);
    // The row keeps its place (no shift when the answer comes), with no button to open.
    expect(text('No warnings or suggestions')).toBeTruthy();
    expect(query(/^Insights/)).toBeNull();
    expect(text('Insights')).toBeNull();
    expect(text(/unavailable/i)).toBeNull();
  });

  it('starts closed, counting the day and the trip apart, and opens in groups', async () => {
    insightsMock.mockResolvedValue(answer([budget, cancelled, emptyDays, nights, otherDay]));
    await open();
    const header = button(
      'Insights. This day: 1 warning · Trip: 1 warning, 2 suggestions · Other days: 1 suggestion',
    );
    expect(header.props.accessibilityState.expanded).toBe(false);
    // Closed: only the totals, warnings first; the breakdown by day is inside.
    expect(text('2 warnings')).toBeTruthy();
    expect(screen.getByText(/3 suggestions/)).toBeTruthy();
    expect(text(/This day:/)).toBeNull();
    expect(text(/Over budget/)).toBeNull();
    // The bookings are only read to name them, once somebody looks.
    expect(bookingsMock).not.toHaveBeenCalled();

    await toggle();
    expect(button(/^Insights\./).props.accessibilityState.expanded).toBe(true);
    expect(screen.getByLabelText('This day')).toBeTruthy();
    expect(text('This day · 1 warning')).toBeTruthy();
    expect(text('Over budget by €120.00')).toBeTruthy();
    expect(text('Booking “Hotel Alfama” is cancelled')).toBeTruthy();
    expect(text('No accommodation booking for 1 night')).toBeTruthy();
    expect(text('Nothing planned on 2 days')).toBeTruthy();
    // Said in words, not only in colour.
    expect(screen.getAllByText('Warning').length).toBe(2);
    expect(screen.getAllByText('Suggestion').length).toBe(2);
    expect(button(/^Show Fri 13 Mar 2099|^Show .*13 Mar 2099: 1 suggestion/)).toBeTruthy();
    // Another day's own insight is not repeated here.
    expect(text(/has no location/)).toBeNull();
  });

  it('follows the selected day, without repeating what is about the whole trip', async () => {
    insightsMock.mockResolvedValue(answer([budget, cancelled, otherDay]));
    await open();
    await toggle();
    await press(/^Show .*13 Mar 2099/);
    expect(button(/^Insights\./).props.accessibilityLabel).toBe(
      'Insights. This day: 1 suggestion · Trip: 1 warning · Other days: 1 warning',
    );
    expect(text('“Sintra” has no location')).toBeTruthy();
    expect(screen.getAllByText('Over budget by €120.00')).toHaveLength(1);
    expect(text(/is cancelled/)).toBeNull();
  });

  it('opens the activity an insight is about', async () => {
    insightsMock.mockResolvedValue(answer([cancelled]));
    await open();
    await toggle();
    const push = jest.spyOn(router, 'push');
    await press(/^Warning: Booking “Hotel Alfama” is cancelled/);
    expect(push).toHaveBeenCalledWith(expect.stringContaining('/trips/t1/activities/tower'));
  });

  it('says that records which are gone are no longer listed, and offers nothing to open', async () => {
    insightsMock.mockResolvedValue(
      answer([{ ...cancelled, activityIds: ['ghost'], bookingIds: ['gone'] } as InsightDto]),
    );
    await open();
    await toggle();
    expect(text('A booking no longer listed is cancelled')).toBeTruthy();
    expect(screen.getByText(/An activity no longer listed is still planned/)).toBeTruthy();
    expect(query(/Open activity/)).toBeNull();
  });

  it('says honestly that the list was cut short, and lists a long group in two steps', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      ...emptyDays,
      dates: [`2099-04-0${i + 1}`],
    }));
    insightsMock.mockResolvedValue(answer(many, 240));
    await open();
    // Closed: the counts of what is listed, and the cut said at once, on its own line.
    expect(text(/· 7 suggestions · Showing 7 of 240$/)).toBeTruthy();
    expect(button(/^Insights\..*Showing 7 of 240/)).toBeTruthy();
    await toggle();
    expect(text(/Showing 7 of 240 insights/)).toBeTruthy();
    expect(screen.getAllByText('Nothing planned on 1 day')).toHaveLength(5);
    await press('Show all 7 insights: Whole trip');
    expect(screen.getAllByText('Nothing planned on 1 day')).toHaveLength(7);
  });

  it('leaves the itinerary usable when they cannot be read, and reads again on request', async () => {
    insightsMock.mockRejectedValue(http(500));
    await open();
    await advance(5000);
    expect(text('Insights are unavailable right now.')).toBeTruthy();
    expect(text('Tower')).toBeTruthy();
    expect(button('Add activity to this day')).toBeTruthy();
    insightsMock.mockResolvedValue(answer([budget]));
    await press('Retry insights');
    expect(button(/^Insights\./)).toBeTruthy();
  });

  it('keeps what it had, marked as possibly old, when a later read fails', async () => {
    insightsMock.mockResolvedValue(answer([budget]));
    await open();
    await toggle();
    insightsMock.mockRejectedValue(http(500));
    await live('finance');
    await advance(5000);
    expect(text('Over budget by €120.00')).toBeTruthy();
    expect(text(/These may be out of date/)).toBeTruthy();
  });

  it.each(['trip', 'finance', 'bookings'] as const)(
    'reads again, once, after a live %s change, keeping what is shown meanwhile',
    async (area) => {
      insightsMock.mockResolvedValue(answer([budget]));
      await open();
      await toggle();
      insightsMock.mockClear();
      insightsMock.mockImplementation(() => new Promise(() => {}));
      await live(area);
      expect(insightsMock).toHaveBeenCalledTimes(1);
      expect(text('Over budget by €120.00')).toBeTruthy();
    },
  );

  it('reads again when the activities change, and not when they are read unchanged', async () => {
    await open();
    insightsMock.mockClear();
    await live('itinerary');
    expect(insightsMock).not.toHaveBeenCalled();
    onServer('tower', { title: 'Tower of Belém' });
    insightsMock.mockResolvedValue(answer([budget]));
    await live('itinerary');
    expect(insightsMock).toHaveBeenCalledTimes(1);
    expect(button(/^Insights\./)).toBeTruthy();
  });

  it('is kept per account, and forgotten when the trip is lost', async () => {
    insightsMock.mockImplementation(async (_t, _s, user: string) =>
      answer(user === 'user-1' ? [budget] : [emptyDays]),
    );
    await open();
    expect(button('Insights. Trip: 1 warning')).toBeTruthy();
    await toggle();
    await switchUser('user-2');
    await advance(100);
    expect(insightsMock.mock.calls.at(-1)![2]).toBe('user-2');
    expect(text('Over budget by €120.00')).toBeNull();
    // Closed again, and its own.
    expect(button('Insights. Trip: 1 suggestion').props.accessibilityState.expanded).toBe(false);
    expect(client.getQueryData(insightKeys.trip('user-2', 't1'))).toEqual(answer([emptyDays]));
    await act(async () => {
      purgeTrip(client, 'user-2', 't1');
    });
    expect(client.getQueryData(insightKeys.trip('user-2', 't1'))).toBeUndefined();
  });

  it('does not repeat an overlap that a travel row on screen already warns about', async () => {
    insightsMock.mockResolvedValue(answer([overlap]));
    server = [breakfast, { ...tower, startTime: '09:30' }, square];
    routeMock.mockImplementation(async (_t, request: RouteRequest): Promise<DayRoutesDto> => ({
      date: request.date,
      attribution: [{ text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' }],
      legs: [
        ['breakfast', 'tower', 0],
        ['tower', 'square', 2],
      ].map(([from, to, toVersion], i) => ({
        fromActivityId: from as string,
        toActivityId: to as string,
        fromVersion: 0,
        toVersion: i === 1 ? (toVersion as number) : 0,
        mode: 'WALK',
        status: 'OK',
        distanceMeters: 100,
        durationSeconds: 60,
        geometry: null,
        warning:
          i === 0 ? { type: 'OVERLAP', availableSeconds: -1800, requiredSeconds: null } : null,
        retryAfterSeconds: null,
      })),
    }));
    await open();
    expect(button('Insights. This day: 1 warning')).toBeTruthy();
    await press('Show routes');
    expect(query(/^Insights/)).toBeNull();
    await press('Hide routes');
    expect(button('Insights. This day: 1 warning')).toBeTruthy();
  });
});

describe('optimize day', () => {
  it('is offered only where two planned activities without a time can be reordered', async () => {
    await open();
    expect(button(OPTIMIZE)).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: /13 Mar/ }));
    await advance(0);
    expect(query(OPTIMIZE)).toBeNull();
  });

  it('asks for nothing until told to, then compares the two orders', async () => {
    await open();
    await press(OPTIMIZE);
    expect(suggestMock).not.toHaveBeenCalled();
    expect(text(/Straight-line estimates/)).toBeTruthy();
    await press('Suggest order');
    expect(suggestMock).toHaveBeenCalledTimes(1);
    expect(suggestMock.mock.calls[0].slice(0, 2)).toEqual(['t1', { date: DAY }]);
    expect(suggestMock.mock.calls[0][3]).toBe('user-1');
    expect(text('About 2.4 km shorter')).toBeTruthy();
    expect(text(/6\.3 km now, 3\.9 km suggested\. Straight-line estimates/)).toBeTruthy();
    expect(text(/Measured from “Breakfast” \(09:00\)\. Timed activities keep/)).toBeTruthy();
    expect(order('Current order')).toEqual([
      'Tower',
      'Square',
      'Done already. Completed · stays here',
      'Monastery',
    ]);
    expect(order('Suggested order')).toEqual([
      'Square',
      'Monastery',
      'Done already. Completed · stays here',
      'Tower',
    ]);
    // Nothing is written by looking.
    expect(applyMock).not.toHaveBeenCalled();
    expect(reorderMock).not.toHaveBeenCalled();
  });

  it('sends the chosen first activity and marks it', async () => {
    await open();
    await press(OPTIMIZE);
    await press('Start with: Any activity');
    // Neither the completed nor the timed one can be asked to come first.
    expect(screen.queryByRole('menuitem', { name: 'Done already' })).toBeNull();
    const option = screen.getByLabelText('Square');
    await fireEvent.press(option);
    await advance(100);
    await press('Suggest order');
    expect(suggestMock.mock.calls[0][1]).toEqual({ date: DAY, startActivityId: 'square' });
    expect(order('Suggested order')[0]).toBe('Square. Start you chose');
  });

  it('dismisses without writing, and asks again only when asked again', async () => {
    await open();
    await suggest();
    await press('Dismiss');
    expect(query('Apply order')).toBeNull();
    await press(OPTIMIZE);
    expect(query('Apply order')).toBeNull();
    expect(suggestMock).toHaveBeenCalledTimes(1);
    expect(applyMock).not.toHaveBeenCalled();
  });

  it.each([
    ['NO_SHORTER_ORDER', 'No shorter order found'],
    ['SAVING_TOO_SMALL', 'Not worth changing'],
  ] as const)('explains %s and offers nothing to apply', async (reason, title) => {
    suggestMock.mockResolvedValue(
      none({ status: 'NO_IMPROVEMENT', reason, savedMeters: 0, savedPercent: 0 }),
    );
    await open();
    await suggest();
    expect(text(title)).toBeTruthy();
    expect(query('Apply order')).toBeNull();
    await press('Change start');
    expect(button('Suggest order')).toBeTruthy();
  });

  it.each([
    ['NOTHING_TO_REORDER', 'Nothing to reorder'],
    ['TRANSPORT_ACTIVITY', 'This day includes transport'],
    ['MISSING_LOCATION', 'Some locations are missing'],
  ] as const)('explains why %s blocks it', async (reason, title) => {
    suggestMock.mockResolvedValue(
      blocked(reason, reason === 'NOTHING_TO_REORDER' ? [] : ['monastery']),
    );
    await open();
    await suggest();
    expect(text(title)).toBeTruthy();
    expect(query('Apply order')).toBeNull();
    // A location can be added from here; transport is not something to edit away.
    expect(query('Edit Monastery') !== null).toBe(reason === 'MISSING_LOCATION');
  });

  it('applies on confirmation only: the proposal and its snapshot unchanged', async () => {
    const proposal = suggestion();
    suggestMock.mockResolvedValue(proposal);
    await open();
    await suggest();
    await press('Apply order');
    expect(applyMock).toHaveBeenCalledTimes(1);
    expect(applyMock.mock.calls[0]).toEqual([
      't1',
      { date: DAY, activityIds: PROPOSED, snapshot: proposal.snapshot },
      'user-1',
    ]);
    expect(applyMock.mock.calls[0][1].snapshot).toBe(proposal.snapshot);
    expect(reorderMock).not.toHaveBeenCalled();
    expect(text('New order applied')).toBeTruthy();
    expect(query('Apply order')).toBeNull();
    const cached = client.getQueryData<ActivityDto[]>(['itinerary', 'user-1', 'trip', 't1'])!;
    expect(cached.find((a) => a.id === 'square')!.position).toBe(0);
  });

  it('sends one request however often Apply is pressed, and cannot be closed meanwhile', async () => {
    let finish!: () => void;
    applyMock.mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve('APPLIED'))),
    );
    await open();
    await suggest();
    await click(button('Apply order'));
    await click(button('Apply order'));
    await click(button('Close'));
    await click(button('Dismiss'));
    expect(applyMock).toHaveBeenCalledTimes(1);
    expect(button('Apply order').props.accessibilityState.busy).toBe(true);
    await act(async () => {
      reorderServer(PROPOSED);
      finish();
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(query('Apply order')).toBeNull();
  });

  it('says that an order already in place proves nothing, and does not call it applied', async () => {
    applyMock.mockImplementation(async () => {
      reorderServer(PROPOSED);
      return 'ALREADY_IN_PLACE';
    });
    await open();
    await suggest();
    await press('Apply order');
    expect(text(IN_PLACE_MESSAGE)).toBeTruthy();
    expect(text('New order applied')).toBeNull();
    expect(query('Apply order')).toBeNull();
    await press('Check again');
    expect(suggestMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [http(409, 'itinerary_changed'), CHANGED_MESSAGE],
    [http(400), REJECTED_MESSAGE],
  ])('drops a proposal the server refuses and waits to be asked again', async (error, message) => {
    applyMock.mockRejectedValue(error);
    await open();
    await suggest();
    onServer('tower', { title: 'Renamed' });
    listMock.mockClear();
    await press('Apply order');
    expect(text(message)).toBeTruthy();
    expect(query('Apply order')).toBeNull();
    // The itinerary was read again; nothing was regenerated or resent.
    expect(listMock).toHaveBeenCalled();
    expect(suggestMock).toHaveBeenCalledTimes(1);
    expect(applyMock).toHaveBeenCalledTimes(1);
    expect(reorderMock).not.toHaveBeenCalled();
    await press('Suggest again');
    expect(suggestMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['an edit by someone else', () => onServer('monastery', { title: 'Renamed' })],
    ['a manual reorder', () => reorderServer(['square', 'tower', 'done', 'monastery'])],
    ['a deletion', () => (server = server.filter((a) => a.id !== 'monastery'))],
  ])('withdraws the proposal as soon as a live update shows %s', async (_name, change) => {
    await open();
    await suggest();
    change();
    await live('itinerary');
    expect(text(CHANGED_MESSAGE)).toBeTruthy();
    expect(query('Apply order')).toBeNull();
    expect(applyMock).not.toHaveBeenCalled();
  });

  it('keeps the proposal through a change of another day', async () => {
    await open();
    await suggest();
    onServer('sintra', { title: 'Sintra again' });
    await live('itinerary');
    expect(button('Apply order')).toBeTruthy();
  });

  it('waits as long as the server says, with no retry of its own', async () => {
    suggestMock.mockRejectedValue(http(429, 'day_order_throttled', 3));
    await open();
    await suggest();
    expect(text(/Too many suggestions were requested/)).toBeTruthy();
    expect(button('Try again in 3 s').props.accessibilityState.disabled).toBe(true);
    // Closing and opening does not get round it.
    await press('Cancel');
    await press(OPTIMIZE);
    expect(query('Suggest order')).toBeNull();
    for (let i = 0; i < 4; i += 1) await advance(1000);
    expect(suggestMock).toHaveBeenCalledTimes(1);
    suggestMock.mockResolvedValue(suggestion());
    await press('Suggest order');
    expect(button('Apply order')).toBeTruthy();
  });

  it.each([new ApiError('network', 0, 'x'), http(503)])(
    'says a failed request for a suggestion failed, and lets it be asked again',
    async (error) => {
      suggestMock.mockRejectedValue(error);
      await open();
      await suggest();
      expect(screen.getByText(/Couldn't get a suggestion/)).toBeTruthy();
      expect(suggestMock).toHaveBeenCalledTimes(1);
      expect(button('Suggest order')).toBeTruthy();
    },
  );

  it('does not claim an apply failed when nobody knows; retrying sends the same request', async () => {
    applyMock.mockRejectedValue(new ApiError('network', 0, 'x'));
    await open();
    await suggest();
    await press('Apply order');
    expect(text(/couldn't confirm the order was applied.*Trying again is safe/)).toBeTruthy();
    expect(applyMock).toHaveBeenCalledTimes(1);
    applyMock.mockImplementation(async () => {
      reorderServer(PROPOSED);
      return 'APPLIED';
    });
    await press('Try applying the order again');
    expect(applyMock).toHaveBeenCalledTimes(2);
    expect(applyMock.mock.calls[1]).toEqual(applyMock.mock.calls[0]);
    expect(text('New order applied')).toBeTruthy();
  });

  it('says so when the read after an unanswered apply shows the order in place', async () => {
    applyMock.mockImplementation(async () => {
      reorderServer(PROPOSED);
      throw new ApiError('timeout', 0, 'x');
    });
    await open();
    await suggest();
    await press('Apply order');
    expect(text(/the day now shows the suggested order/)).toBeTruthy();
    expect(query('Try applying the order again')).toBeNull();
  });

  it('marks calculated routes as out of date after applying', async () => {
    routeMock.mockImplementation(async (_t, request: RouteRequest): Promise<DayRoutesDto> => {
      const stops = [breakfast, tower, square, done, monastery];
      return {
        date: request.date,
        attribution: [{ text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' }],
        legs: stops.slice(1).map((to, i) => ({
          fromActivityId: stops[i].id,
          toActivityId: to.id,
          fromVersion: stops[i].version,
          toVersion: to.version,
          mode: 'WALK',
          status: 'OK',
          distanceMeters: 100,
          durationSeconds: 60,
          geometry: null,
          warning: null,
          retryAfterSeconds: null,
        })),
      };
    });
    await open();
    await press('Show routes');
    expect(text('Itinerary changed. Update to refresh.')).toBeNull();
    await suggest();
    await press('Apply order');
    expect(text('Itinerary changed. Update to refresh.')).toBeTruthy();
    expect(routeMock).toHaveBeenCalledTimes(1);
  });

  it('forgets the proposal for another account', async () => {
    await open();
    await suggest();
    await switchUser('user-2');
    expect(query('Apply order')).toBeNull();
    expect(text(/km shorter/)).toBeNull();
    expect(applyMock).not.toHaveBeenCalled();
  });

  it('shows nothing of the trip once access to it is gone', async () => {
    await open();
    await suggest();
    applyMock.mockRejectedValue(http(404));
    listMock.mockRejectedValue(http(404));
    getTripMock.mockRejectedValue(http(404));
    await press('Apply order');
    expect(text('Trip not found')).toBeTruthy();
    expect(text('Tower')).toBeNull();
  });

  it('leaves the manual order controls working through their own route', async () => {
    reorderMock.mockImplementation(async (_t, input: { activityIds: string[] }) => {
      reorderServer(input.activityIds);
    });
    await open();
    // The drag handle's own "move down" (what a screen reader offers); the menu no longer has one.
    await fireEvent(screen.getByLabelText('Reorder Tower'), 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    await advance(100);
    expect(reorderMock.mock.calls[0][1]).toEqual({
      date: DAY,
      activityIds: ['square', 'tower', 'done', 'monastery'],
      expectedActivityIds: ['tower', 'square', 'done', 'monastery'],
    });
    expect(applyMock).not.toHaveBeenCalled();
  });

  it('never says, even in passing, that nothing was applied once it was', async () => {
    const seen: boolean[] = [];
    await open();
    await suggest();
    const stop = client.getQueryCache().subscribe(() => seen.push(text(CHANGED_MESSAGE) !== null));
    await press('Apply order');
    stop();
    expect(seen).not.toContain(true);
    expect(text(CHANGED_MESSAGE)).toBeNull();
    expect(query('Apply order')).toBeNull();
  });

  it('cannot be left with Back while an apply is on its way, so its outcome is seen', async () => {
    let refuse!: () => void;
    applyMock.mockImplementation(
      () => new Promise((_ok, no) => (refuse = () => no(http(409, 'itinerary_changed')))),
    );
    await open();
    await suggest();
    await click(button('Apply order'));
    await act(async () => {
      router.back();
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(button('Apply order')).toBeTruthy();
    await act(async () => {
      refuse();
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(text(CHANGED_MESSAGE)).toBeTruthy();
    // Once answered, Back leaves as ever.
    await act(async () => {
      router.back();
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(query('Suggest again')).toBeNull();
  });

  it('claims nothing about other starts when a first activity was asked for', async () => {
    suggestMock.mockResolvedValue(
      none({
        status: 'NO_IMPROVEMENT',
        reason: 'NO_SHORTER_ORDER',
        savedMeters: 0,
        savedPercent: 0,
      }),
    );
    await open();
    await press(OPTIMIZE);
    await press('Start with: Any activity');
    await fireEvent.press(screen.getByLabelText('Square'));
    await advance(100);
    await press('Suggest order');
    expect(text('No worthwhile order from this start')).toBeTruthy();
    expect(text(/present order is already a good one/)).toBeNull();
  });
});

describe('retrying insights', () => {
  it('keeps the row while a retry reads, also when it fails again', async () => {
    insightsMock.mockRejectedValue(http(500));
    await open();
    await advance(5000);
    let fail!: () => void;
    insightsMock.mockImplementation(() => new Promise((_ok, no) => (fail = () => no(http(500)))));
    await press('Retry insights');
    expect(text('Insights are unavailable right now.')).toBeTruthy();
    expect(button('Retry insights').props.accessibilityState.busy).toBe(true);
    await act(async () => {
      fail();
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(button('Retry insights')).toBeTruthy();
  });
});
