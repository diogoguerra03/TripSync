import { focusManager, onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { router } from 'expo-router';
import { cleanup, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { act } from 'react';
import { Linking, Text } from 'react-native';

import { listActivities, reorderActivities, type ActivityDto } from '@/api/activities';
import { ApiError } from '@/api/client';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { calculateRoutes, type DayRoutesDto, type RouteRequest } from '@/api/routes';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import { FeedbackProvider } from '@/components/feedback';
import { afterAccepted } from '@/features/invitations/invitationCache';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';
import { purgeTrip } from '@/features/realtime/purge';
import { dropFromList } from '@/features/trips/tripCache';

import { itineraryKeys } from './itineraryCache';
import { dropRoutes, routeKeys, startCalculation, type RouteWait } from './routeCache';
import { CHANGED_WHILE_CALCULATING_MESSAGE } from './routeLogic';

/**
 * Routing in the Itinerary tab: real expo-router, trip stack and details page. Only the network
 * (api/*), the session, the tab navigator and the map renderer are stand-ins.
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
let mockMapSupported = false;
let mockMapProps: import('@/features/maps/types').TripMapProps | null = null;
jest.mock('@/features/maps/TripMap', () => ({
  get mapSupported() {
    return mockMapSupported;
  },
  TripMap: (props: import('@/features/maps/types').TripMapProps) => {
    mockMapProps = props;
    return null;
  },
}));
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
jest.mock('@/api/routes', () => ({
  ...jest.requireActual('@/api/routes'),
  calculateRoutes: jest.fn(),
}));

const getTripMock = getTrip as jest.Mock;
const listMock = listActivities as jest.Mock;
const reorderMock = reorderActivities as jest.Mock;
const routeMock = calculateRoutes as jest.Mock;

const trip: TripDto = {
  id: 't1',
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2099-03-12',
  endDate: '2099-03-18',
  description: null,
  ownerId: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  role: 'OWNER',
  memberCount: 2,
};

const at = (latitude: number, longitude: number) => ({
  latitude,
  longitude,
  source: 'GEOAPIFY' as const,
  placeId: null,
  attribution: null,
});
const activity = (id: string, title: string, over: Partial<ActivityDto> = {}): ActivityDto => ({
  id,
  tripId: 't1',
  title,
  description: null,
  category: 'OTHER',
  date: '2099-03-12',
  startTime: null,
  endTime: null,
  locationName: null,
  address: null,
  place: null,
  status: 'PLANNED',
  position: 0,
  version: 0,
  createdBy: { userId: 'user-1', displayName: 'Ana' },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});
const alpha = activity('alpha', 'Alpha', { startTime: '09:00', place: at(38.71, -9.14) });
const beta = activity('beta', 'Beta', { place: at(38.72, -9.13), position: 1 });
const off = activity('off', 'Called off', { status: 'CANCELLED', position: 2 });
const gamma = activity('gamma', 'Gamma', { place: at(38.73, -9.12), position: 3 });
const other = activity('other', 'Other day', { date: '2099-03-13', place: at(38.7, -9.1) });

let server: ActivityDto[] = [];
const onServer = (id: string, patch: Partial<ActivityDto>) => {
  server = server.map((a) => (a.id === id ? { ...a, ...patch, version: a.version + 1 } : a));
};

const credits = [
  { text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' },
  { text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
];
type Leg = DayRoutesDto['legs'][number];
/** The answer the server would give: the legs of the day's activities, as asked. */
function answerFor(request: RouteRequest, change: Record<number, Partial<Leg>> = {}): DayRoutesDto {
  const stops = server
    .filter((a) => a.date === request.date && a.status !== 'CANCELLED')
    .sort(
      (x, y) => (x.startTime ?? '99').localeCompare(y.startTime ?? '99') || x.position - y.position,
    );
  return {
    date: request.date,
    attribution: credits,
    legs: stops.slice(1).map((to, i) => {
      const from = stops[i];
      const asked = request.overrides.find(
        (o) => o.fromActivityId === from.id && o.toActivityId === to.id,
      );
      return {
        fromActivityId: from.id,
        toActivityId: to.id,
        fromVersion: from.version,
        toVersion: to.version,
        mode: asked?.mode ?? request.mode,
        status: 'OK',
        distanceMeters: 1200 + i * 1000,
        durationSeconds: 900,
        geometry: {
          type: 'LineString',
          coordinates: [
            [from.place?.longitude ?? 0, from.place?.latitude ?? 0],
            [to.place?.longitude ?? 0, to.place?.latitude ?? 0],
          ],
        },
        warning: null,
        retryAfterSeconds: null,
        ...change[i],
      };
    }),
  };
}
const failed = (status: Leg['status'], retryAfterSeconds: number | null = null): Partial<Leg> => ({
  status,
  distanceMeters: null,
  durationSeconds: null,
  geometry: null,
  retryAfterSeconds,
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
};

beforeEach(() => {
  [getTripMock, listMock, reorderMock, routeMock].forEach((m) => m.mockReset());
  (listTrips as jest.Mock).mockReset().mockResolvedValue([trip]);
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  mockUserId = 'user-1';
  mockMapSupported = false;
  mockMapProps = null;
  server = [alpha, beta, off, gamma, other];
  getTripMock.mockResolvedValue(trip);
  listMock.mockImplementation(async () => server);
  routeMock.mockImplementation(async (_trip, request: RouteRequest) => answerFor(request));
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  // The spies on links, with what they recorded.
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

const open = async () => {
  await renderRouter(appRoutes, { initialUrl: '/trips/t1?section=itinerary' });
  await screen.findByText('Unscheduled', { includeHiddenElements: true });
};
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.press(button(name));
const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const show = async () => {
  await press('Show routes');
  await advance(0);
};
const update = async () => {
  await press('Update routes');
  await advance(0);
};
const reread = () =>
  act(async () => {
    await client.invalidateQueries({ queryKey: itineraryKeys.trip('user-1', 't1') });
    await jest.advanceTimersByTimeAsync(0);
  });
const mode = (name: 'Walking' | 'Driving') => fireEvent.press(screen.getByRole('radio', { name }));
const dayTab = (name: RegExp) => fireEvent.press(screen.getByRole('tab', { name }));
const disabled = (name: string) => button(name).props.accessibilityState.disabled === true;
const row = (from: string, to: string) => screen.queryByLabelText(`Travel from ${from} to ${to}`);
const text = (content: string | RegExp) => screen.queryByText(content);
const figures = () => screen.queryAllByText(/ min · .* k?m$/);
const cachedDay = (user = 'user-1') => client.getQueryData(routeKeys.day(user, 't1', '2099-03-12'));
const STALE = 'Itinerary changed. Update to refresh.';
const http = (status: number, code?: string, retryAfterSeconds?: number) =>
  new ApiError('http', status, 'x', { code, retryAfterSeconds });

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

/** Second by second: the countdown schedules its next tick only after rendering the last one. */
const wait = async (seconds: number) => {
  for (let i = 0; i < seconds; i += 1) await advance(1000);
};

/** A calculation that answers when told to. */
function held() {
  let resolve!: (value: DayRoutesDto) => void;
  let reject!: (error: unknown) => void;
  routeMock.mockImplementation(
    () =>
      new Promise((ok, no) => {
        resolve = ok;
        reject = no;
      }),
  );
  // What the server would answer from what it held when it was asked.
  const response = answerFor({ date: '2099-03-12', mode: 'WALK', overrides: [] });
  return {
    signal: () => routeMock.mock.calls.at(-1)![2] as AbortSignal,
    answer: () =>
      act(async () => {
        resolve(response);
        await jest.advanceTimersByTimeAsync(0);
      }),
    /** As a request that was abandoned, or that failed late, does. */
    fail: (error: unknown = new ApiError('network', 0, 'x')) =>
      act(async () => {
        reject(error);
        await jest.advanceTimersByTimeAsync(0);
      }),
  };
}

const wide = async () => {
  mockMapSupported = true;
  await open();
  await act(async () => {
    fireEvent(screen.getByTestId('itinerary-workspace'), 'layout', {
      nativeEvent: { layout: { width: 1200 } },
    });
  });
};

describe('nothing is calculated without being asked', () => {
  it('not on opening, choosing a day or mode, edits or rereads', async () => {
    await open();
    await dayTab(/13 March/);
    await dayTab(/12 March/);
    await mode('Driving');
    await mode('Walking');
    onServer('beta', { place: at(38.8, -9) });
    await reread();
    await act(async () => {
      await client.invalidateQueries();
      await jest.advanceTimersByTimeAsync(60_000);
    });

    expect(routeMock).not.toHaveBeenCalled();
    expect(row('Alpha', 'Beta')).toBeNull();
    expect(text('Routes:')).toBeNull();
  });

  it('nor once routes are shown', async () => {
    await open();
    await show();
    onServer('beta', { place: at(38.8, -9) });
    await reread();
    await mode('Driving');
    await act(async () => {
      await client.invalidateQueries();
      router.setParams({ day: '2099-03-13' });
      await jest.advanceTimersByTimeAsync(120_000);
    });
    await dayTab(/12 March/);

    expect(routeMock).toHaveBeenCalledTimes(1);
  });
});

describe('calculating', () => {
  it('asks once for the selected day, and shows the legs with their credits and links', async () => {
    const opened = jest.spyOn(Linking, 'openURL').mockImplementation(async () => {});
    await open();
    await show();

    expect(routeMock).toHaveBeenCalledTimes(1);
    expect(routeMock.mock.calls[0].slice(0, 2)).toEqual([
      't1',
      { date: '2099-03-12', mode: 'WALK', overrides: [] },
    ]);
    expect(routeMock.mock.calls[0][3]).toBe('user-1');
    expect(row('Alpha', 'Beta')).not.toBeNull();
    // The cancelled activity is left out: the leg goes past it, and says where to.
    expect(row('Beta', 'Gamma')).not.toBeNull();
    expect(row('Beta', 'Called off')).toBeNull();
    expect(text('To Gamma')).not.toBeNull();
    expect(text('15 min · 1.2 km')).not.toBeNull();
    expect(text('15 min · 2.2 km')).not.toBeNull();
    expect(text('Routes calculated.')).not.toBeNull();
    expect(text('Routes:')).not.toBeNull();
    // Beside the credits of the saved locations, the routes carry their own.
    expect(screen.getAllByRole('link', { name: 'Powered by Geoapify' })).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: '© OpenStreetMap contributors' })).toHaveLength(2);
    // Nothing is left to calculate.
    expect(disabled('Update routes')).toBe(true);
    await click(button('Update routes'));
    expect(routeMock).toHaveBeenCalledTimes(1);

    for (const way of ['Public transport', 'Walking']) {
      await press('Directions in Google Maps from Alpha to Beta');
      await fireEvent.press(screen.getByLabelText(`${way} in Google Maps from Alpha to Beta`));
      await advance(1000);
    }
    await fireEvent.press(screen.getAllByRole('link', { name: 'Powered by Geoapify' })[0]);
    expect(opened.mock.calls.map(([url]) => url)).toEqual([
      'https://www.google.com/maps/dir/?api=1&origin=38.71%2C-9.14&destination=38.72%2C-9.13&travelmode=transit',
      'https://www.google.com/maps/dir/?api=1&origin=38.71%2C-9.14&destination=38.72%2C-9.13&travelmode=walking',
      'https://www.geoapify.com/',
    ]);
  });

  it('shows that it is working, and sends one request however often it is pressed', async () => {
    const calculation = held();
    await open();
    const event = { currentTarget: 1, target: 1, nativeEvent: {}, stopPropagation: () => {} };
    // Twice with no render in between: only a guard that holds at once can stop the second.
    const main = button('Show routes');
    await act(async () => {
      main.props.onClick(event);
      main.props.onClick(event);
    });
    await click(button('Calculating…'));

    expect(routeMock).toHaveBeenCalledTimes(1);
    expect(text('Calculating routes…')).not.toBeNull();
    expect(button('Calculating…').props.accessibilityState.busy).toBe(true);
    await calculation.answer();
    expect(figures()).toHaveLength(2);
  });

  it('hides and shows again without asking', async () => {
    await open();
    await show();
    await press('Hide routes');
    expect(row('Alpha', 'Beta')).toBeNull();
    expect(text('Routes:')).toBeNull();

    await press('Show routes');
    expect(figures()).toHaveLength(2);
    expect(routeMock).toHaveBeenCalledTimes(1);
  });

  it('keeps each day apart', async () => {
    server = [...server, activity('later', 'Later', { date: '2099-03-13', place: at(38.6, -9) })];
    await open();
    await show();
    await dayTab(/13 March/);
    expect(figures()).toHaveLength(0);
    expect(button('Show routes')).toBeTruthy();

    await dayTab(/12 March/);
    expect(figures()).toHaveLength(2);
    expect(routeMock).toHaveBeenCalledTimes(1);
  });

  it('offers no routes for a day without two activities to travel between', async () => {
    server = [alpha, off];
    await open();
    expect(screen.queryByRole('button', { name: 'Show routes' })).toBeNull();
    expect(text('Routes need two activities on this day that are not cancelled.')).not.toBeNull();
  });

  it('shows what worked beside what did not, with warnings, and waits as told', async () => {
    server = [alpha, beta, { ...gamma, place: null }];
    routeMock.mockImplementation(async (_t, request: RouteRequest) =>
      answerFor(request, {
        0: {
          ...failed('DAILY_LIMIT', 5),
          warning: { type: 'OVERLAP', availableSeconds: -600, requiredSeconds: null },
        },
        1: failed('MISSING_LOCATION'),
      }),
    );
    await open();
    await show();

    expect(text("Today's route limit is reached")).not.toBeNull();
    expect(text('10 min overlap')).not.toBeNull();
    expect(text('Add a location to Gamma')).not.toBeNull();
    expect(text('0 of 2 routes calculated.')).not.toBeNull();
    expect(figures()).toHaveLength(0);
    // No directions where a position is missing.
    expect(
      screen.queryByRole('button', { name: 'Directions in Google Maps from Beta to Gamma' }),
    ).toBeNull();
    expect(text('Try again in 5 s.')).not.toBeNull();
    expect(disabled('Update routes')).toBe(true);
    await click(button('Update routes'));
    expect(routeMock).toHaveBeenCalledTimes(1);

    await wait(6);
    expect(text(/Try again in/)).toBeNull();
    expect(disabled('Update routes')).toBe(false);
    expect(routeMock).toHaveBeenCalledTimes(1);
    await update();
    expect(routeMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'a timeout',
      new ApiError('timeout', 0, 'x'),
      'Calculating the routes took too long. Try again.',
    ],
    [
      'no connection',
      new ApiError('network', 0, 'x'),
      "Couldn't reach TripSync. Check your connection and try again.",
    ],
    ['an unavailable service', http(503), 'Route calculation is not available right now.'],
  ])('says so after %s, and asks again only when told to', async (_, error, message) => {
    routeMock.mockRejectedValueOnce(error);
    await open();
    await show();
    await advance(120_000);

    expect(text(message)).not.toBeNull();
    expect(routeMock).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText('Not calculated')).toHaveLength(2);
    expect(text('Routes:')).toBeNull();

    await update();
    expect(routeMock).toHaveBeenCalledTimes(2);
    expect(text(message)).toBeNull();
    expect(figures()).toHaveLength(2);
  });

  it('honours Retry-After of a refused request', async () => {
    routeMock.mockRejectedValueOnce(http(429, 'routing_throttled', 5));
    await open();
    await show();

    expect(disabled('Update routes')).toBe(true);
    // Hiding and showing again does not get around it.
    await press('Hide routes');
    await press('Show routes');
    expect(routeMock).toHaveBeenCalledTimes(1);

    await wait(6);
    await update();
    expect(routeMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a throttled request', http(429, 'routing_throttled', 5)],
    ['a busy service', http(503, 'routing_busy', 5)],
  ])("waits on every day after %s: the limit is the account's", async (_, error) => {
    server = [...server, activity('later', 'Later', { date: '2099-03-13', place: at(38.6, -9) })];
    routeMock.mockRejectedValueOnce(error);
    await open();
    await show();
    await dayTab(/13 March/);
    await press('Show routes');
    await advance(0);

    expect(routeMock).toHaveBeenCalledTimes(1);
    expect(text(/Try again in/)).not.toBeNull();
    await wait(6);
    await update();
    expect(routeMock).toHaveBeenCalledTimes(2);
  });

  /** A calculation started without a screen. */
  const start = (userId: string, tripId: string, date = '2099-03-12') =>
    act(async () => {
      startCalculation(client, {
        userId,
        tripId,
        date,
        stops: [alpha, beta],
        onUnavailable: () => {},
      });
      await jest.advanceTimersByTimeAsync(0);
    });

  it('holds every trip of the account after a refused request, and no other account', async () => {
    routeMock.mockRejectedValueOnce(http(429, 'routing_throttled', 60));
    await start('user-1', 't1');
    await start('user-1', 't2');
    expect(routeMock).toHaveBeenCalledTimes(1);

    await start('user-2', 't1');
    expect(routeMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the longer of two waits', async () => {
    const refuse: ((error: unknown) => void)[] = [];
    routeMock.mockImplementation(() => new Promise((_, reject) => refuse.push(reject)));
    await start('user-1', 't1');
    await start('user-1', 't1', '2099-03-13');
    await act(async () => {
      refuse[1](http(429, 'routing_throttled', 600));
      await jest.advanceTimersByTimeAsync(0);
      refuse[0](http(503, 'routing_busy', 5));
      await jest.advanceTimersByTimeAsync(0);
    });

    const held = client.getQueryData<RouteWait>(routeKeys.wait('user-1'))!;
    expect(held.until - held.from).toBe(600_000);
  });

  it('holds only its own day after refused legs', async () => {
    server = [...server, activity('later', 'Later', { date: '2099-03-13', place: at(38.6, -9) })];
    routeMock.mockImplementationOnce(async (_t, request: RouteRequest) =>
      answerFor(request, { 0: failed('USER_LIMIT', 3600) }),
    );
    await open();
    await show();
    expect(disabled('Update routes')).toBe(true);

    await dayTab(/13 March/);
    await show();
    expect(routeMock).toHaveBeenCalledTimes(2);
  });

  it('keeps an answer overtaken only by an edit routes do not depend on', async () => {
    routeMock.mockImplementationOnce(async (_t, request: RouteRequest) => {
      onServer('beta', { title: 'Beta renamed' });
      return answerFor(request);
    });
    await open();
    await show();
    await advance(0);

    expect(figures()).toHaveLength(2);
    expect(text(CHANGED_WHILE_CALCULATING_MESSAGE)).toBeNull();
    expect(routeMock).toHaveBeenCalledTimes(1);
  });

  it('checks such an answer also once another section is being looked at', async () => {
    let answer!: () => void;
    routeMock.mockImplementationOnce(
      (_t, request: RouteRequest) =>
        new Promise((resolve) => {
          answer = () => resolve(answerFor(request));
        }),
    );
    await open();
    await show();
    await fireEvent.press(screen.getByRole('tab', { name: 'Overview' }));
    onServer('beta', { title: 'Beta renamed' });
    const reads = listMock.mock.calls.length;
    await act(async () => {
      answer();
      await jest.advanceTimersByTimeAsync(0);
    });
    await advance(0);
    expect(listMock.mock.calls.length).toBe(reads + 1);
    await fireEvent.press(screen.getByRole('tab', { name: 'Itinerary' }));
    await advance(0);

    expect(figures()).toHaveLength(2);
    expect(text(CHANGED_WHILE_CALCULATING_MESSAGE)).toBeNull();
  });

  // A live update does both; an activity write cancels.
  it.each(['invalidated', 'cancelled and invalidated', 'cancelled'] as const)(
    'still keeps it when the itinerary query is %s during the check',
    async (how) => {
      routeMock.mockImplementationOnce(async (_t, request: RouteRequest) => {
        onServer('beta', { title: 'Beta renamed' });
        return answerFor(request);
      });
      await open();
      const pending: (() => void)[] = [];
      listMock.mockImplementation(
        () =>
          new Promise((resolve) => {
            const now = server;
            pending.push(() => resolve(now));
          }),
      );
      await show();
      const queryKey = itineraryKeys.trip('user-1', 't1');
      await act(async () => {
        if (how !== 'invalidated') await client.cancelQueries({ queryKey, exact: true });
        if (how !== 'cancelled') void client.invalidateQueries({ queryKey, exact: true });
        await jest.advanceTimersByTimeAsync(0);
      });
      // The check first, then whatever else was started; then the reread it asks for.
      for (let round = 0; round < 2; round += 1) {
        await act(async () => {
          pending.splice(0).forEach((answer) => answer());
          await jest.advanceTimersByTimeAsync(0);
        });
      }

      expect(figures()).toHaveLength(2);
      expect(text(CHANGED_WHILE_CALCULATING_MESSAGE)).toBeNull();
      expect(routeMock).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['answer', null],
    ['404', http(404)],
  ])('abandons the check with the trip, and ignores a late %s', async (_, error) => {
    routeMock.mockImplementationOnce(async (_t, request: RouteRequest) => {
      onServer('beta', { title: 'Beta renamed' });
      return answerFor(request);
    });
    await open();
    let finish!: () => void;
    listMock.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finish = () => (error ? reject(error) : resolve(server));
        }),
    );
    await show();
    expect(listMock.mock.calls.at(-1)![2]).toBe('user-1');
    const signal = listMock.mock.calls.at(-1)![1] as AbortSignal;
    expect(signal.aborted).toBe(false);
    await act(async () => {
      dropRoutes(client, 'user-1', 't1');
    });
    expect(signal.aborted).toBe(true);
    await act(async () => {
      finish();
      await jest.advanceTimersByTimeAsync(0);
    });

    expect(cachedDay()).toBeUndefined();
  });

  it.each([404, 500])('shows no figures when the check fails with %i', async (status) => {
    routeMock.mockImplementationOnce(async (_t, request: RouteRequest) => {
      onServer('beta', { title: 'Beta renamed' });
      return answerFor(request);
    });
    await open();
    // Only the check fails: any later read of the itinerary works.
    listMock.mockRejectedValueOnce(http(status));
    const tripReads = getTripMock.mock.calls.length;
    await show();
    await advance(0);

    expect(figures()).toHaveLength(0);
    if (status === 500) expect(text(CHANGED_WHILE_CALCULATING_MESSAGE)).not.toBeNull();
    else {
      expect(cachedDay()).toBeUndefined();
      expect(getTripMock.mock.calls.length).toBeGreaterThan(tripReads);
    }
  });

  it('drops an answer made from a change the screen did not have', async () => {
    routeMock.mockImplementationOnce(async (_t, request: RouteRequest) => {
      onServer('beta', { place: at(38.8, -9) });
      return answerFor(request);
    });
    await open();
    await show();
    await advance(0);

    expect(figures()).toHaveLength(0);
    expect(text(CHANGED_WHILE_CALCULATING_MESSAGE)).not.toBeNull();
  });

  it('still waits as told by a refused leg of an answer it drops', async () => {
    routeMock.mockImplementationOnce(async (_t, request: RouteRequest) => {
      onServer('beta', { place: at(38.8, -9) });
      return answerFor(request, { 0: failed('USER_LIMIT', 3600) });
    });
    await open();
    await show();
    await advance(0);

    expect(text(CHANGED_WHILE_CALCULATING_MESSAGE)).not.toBeNull();
    expect(text(/^Try again in /)).not.toBeNull();
    expect(disabled('Update routes')).toBe(true);
  });

  it.each([
    ['the server says the day changed', () => Promise.reject(http(409, 'itinerary_changed')), 1],
    [
      'the answer is about another itinerary',
      async (_t: string, request: RouteRequest) => answerFor(request, { 0: { toVersion: 9 } }),
      // The check, then the screen's own reread.
      2,
    ],
  ])('shows nothing and rereads the itinerary when %s', async (_, implementation, rereads) => {
    routeMock.mockImplementationOnce(implementation);
    await open();
    const reads = listMock.mock.calls.length;
    await show();
    await advance(0);

    expect(text(CHANGED_WHILE_CALCULATING_MESSAGE)).not.toBeNull();
    expect(figures()).toHaveLength(0);
    expect(listMock.mock.calls.length).toBe(reads + rereads);
    expect(routeMock).toHaveBeenCalledTimes(1);
  });
});

it('still says why after the reread shows the change that made the server refuse', async () => {
  routeMock.mockImplementationOnce(async () => {
    onServer('beta', { startTime: '10:00' });
    throw http(409, 'itinerary_changed');
  });
  await open();
  await show();
  await advance(0);

  expect(screen.getByText('10:00')).toBeTruthy();
  expect(text(CHANGED_WHILE_CALCULATING_MESSAGE)).not.toBeNull();
});

describe('modes', () => {
  it('changes them only on screen until asked, per leg and back to the day mode', async () => {
    await open();
    await show();
    await press('Travel mode from Alpha to Beta: Walking');
    await fireEvent.press(screen.getByLabelText('Driving from Alpha to Beta'));
    await advance(1000);

    expect(routeMock).toHaveBeenCalledTimes(1);
    expect(text('Out of date')).not.toBeNull();
    // The other leg did not change.
    expect(figures()).toHaveLength(1);
    expect(text('Mode changed. Update to calculate it.')).not.toBeNull();

    await update();
    expect(routeMock.mock.calls[1][1]).toEqual({
      date: '2099-03-12',
      mode: 'WALK',
      overrides: [{ fromActivityId: 'alpha', toActivityId: 'beta', mode: 'DRIVE' }],
    });
    expect(figures()).toHaveLength(2);

    await press('Reset leg modes');
    expect(button('Travel mode from Alpha to Beta: Walking')).toBeTruthy();
    await mode('Driving');
    await update();
    expect(routeMock.mock.calls[2][1]).toEqual({
      date: '2099-03-12',
      mode: 'DRIVE',
      overrides: [],
    });
  });

  it('can be chosen before the first calculation', async () => {
    await open();
    await mode('Driving');
    await show();
    expect(routeMock.mock.calls[0][1].mode).toBe('DRIVE');
  });
});

describe('when the itinerary changes', () => {
  it('keeps the routes through an edit they do not depend on', async () => {
    await open();
    await show();
    onServer('beta', { title: 'Beta renamed', description: 'More' });
    await reread();

    expect(row('Alpha', 'Beta renamed')).not.toBeNull();
    expect(figures()).toHaveLength(2);
    expect(disabled('Update routes')).toBe(true);
  });

  it.each([
    ['a location', () => onServer('beta', { place: at(38.8, -9) })],
    ['a time', () => onServer('beta', { startTime: '10:00' })],
    ['a cancellation', () => onServer('beta', { status: 'CANCELLED' })],
    ['a deletion', () => void (server = server.filter((a) => a.id !== 'gamma'))],
    ['a new activity', () => void (server = [...server, activity('d', 'Delta', { position: 9 })])],
    [
      'a new order',
      () => {
        onServer('beta', { position: 3 });
        onServer('gamma', { position: 1 });
      },
    ],
  ])('marks them out of date after %s from elsewhere', async (_, change) => {
    server = [...server, activity('e', 'Epsilon', { position: 5, place: at(38.6, -9) })];
    await wide();
    await show();
    expect(mockMapProps!.lines!.length).toBeGreaterThan(0);

    change();
    await reread();

    expect(text(STALE)).not.toBeNull();
    expect(figures()).toHaveLength(0);
    expect(mockMapProps!.lines).toEqual([]);
    expect(text('Routes:')).toBeNull();
    expect(disabled('Update routes')).toBe(false);
    expect(routeMock).toHaveBeenCalledTimes(1);
  });

  it('marks them out of date after a reorder here', async () => {
    reorderMock.mockImplementation(async () => {
      onServer('beta', { position: 3 });
      onServer('gamma', { position: 1 });
      return server;
    });
    await open();
    await show();
    await press('Actions for Beta');
    await fireEvent.press(screen.getByLabelText('Move Beta down'));
    await advance(1000);

    expect(text(STALE)).not.toBeNull();
    expect(figures()).toHaveLength(0);
    expect(routeMock).toHaveBeenCalledTimes(1);
  });

  it('does not show a late answer as current', async () => {
    const calculation = held();
    await open();
    await show();
    onServer('beta', { place: at(38.8, -9) });
    await reread();
    await calculation.answer();

    expect(figures()).toHaveLength(0);
    expect(text(STALE)).not.toBeNull();
    expect(routeMock).toHaveBeenCalledTimes(1);
  });
});

describe('answers nobody is waiting for', () => {
  it('are still waited for after hiding and showing, without asking twice', async () => {
    const calculation = held();
    await open();
    await show();
    await press('Hide routes');
    expect(button('Show routes').props.accessibilityState.busy).toBe(false);
    expect(row('Alpha', 'Beta')).toBeNull();

    await press('Show routes');
    expect(routeMock).toHaveBeenCalledTimes(1);
    expect(text('Calculating routes…')).not.toBeNull();
    await calculation.answer();
    expect(figures()).toHaveLength(2);
  });

  it('never replace a newer one', async () => {
    const first = held();
    await open();
    await show();
    const abandoned = first.signal();
    await act(async () => dropRoutes(client, 'user-1', 't1'));
    expect(abandoned.aborted).toBe(true);
    await dayTab(/13 March/);
    await dayTab(/12 March/);

    const second = held();
    await show();
    await first.answer();
    expect(figures()).toHaveLength(0);
    expect(text('Calculating routes…')).not.toBeNull();
    await second.answer();
    expect(figures()).toHaveLength(2);
    expect(routeMock).toHaveBeenCalledTimes(2);
  });

  it('do not cross to another account', async () => {
    const calculation = held();
    await open();
    await show();
    await act(async () => {
      clearQueryClient(client);
      mockUserId = 'user-2';
      mockListeners.forEach((listener) => listener());
    });
    await calculation.answer();

    expect(calculation.signal().aborted).toBe(true);
    expect(cachedDay('user-1')).toBeUndefined();
    expect(cachedDay('user-2')).toBeUndefined();
    expect(figures()).toHaveLength(0);
  });

  it('are not shown to another account, even while the first one is still cached', async () => {
    await open();
    await show();
    await act(async () => {
      mockUserId = 'user-2';
      mockListeners.forEach((listener) => listener());
    });
    await advance(0);

    expect(figures()).toHaveLength(0);
    expect(row('Alpha', 'Beta')).toBeNull();
  });

  it.each([
    ['access is revoked', () => purgeTrip(client, 'user-1', 't1')],
    ['the trip is dropped', () => dropFromList(client, 'user-1', 't1')],
  ])('are abandoned and nothing is kept once %s', async (_, lose) => {
    const calculation = held();
    await open();
    await show();
    await act(async () => lose());
    expect(calculation.signal().aborted).toBe(true);
    await calculation.answer();

    expect(cachedDay()).toBeUndefined();
  });

  it('forgets calculated routes with the access to the trip', async () => {
    await open();
    await show();
    expect(cachedDay()).toBeDefined();
    await act(async () => purgeTrip(client, 'user-1', 't1'));
    expect(cachedDay()).toBeUndefined();
  });

  it('treats a 404 as the trip being gone, like the other requests of a trip', async () => {
    routeMock.mockRejectedValueOnce(http(404, 'trip_not_found'));
    await open();
    const reads = getTripMock.mock.calls.length;
    await show();
    await advance(0);

    expect(cachedDay()).toBeUndefined();
    expect(getTripMock.mock.calls.length).toBeGreaterThan(reads);
    expect(figures()).toHaveLength(0);
  });
});

describe('on the map', () => {
  it('draws the day only, in the day view, and says how to read the lines', async () => {
    await wide();
    expect(mockMapProps!.lines).toEqual([]);
    const fitted = mockMapProps!.fitKey;
    await show();

    expect(mockMapProps!.lines!.map((l) => [l.key, l.mode])).toEqual([
      ['alpha>beta', 'WALK'],
      ['beta>gamma', 'WALK'],
    ]);
    // The camera is not moved by a route.
    expect(mockMapProps!.fitKey).toBe(fitted);
    expect(screen.getByLabelText('Route lines: dashed line is walking')).toBeTruthy();
    // Beside the list and under the map.
    expect(screen.getAllByText('Routes:')).toHaveLength(2);

    await fireEvent.press(screen.getByRole('radio', { name: 'Whole trip' }));
    expect(mockMapProps!.lines).toEqual([]);
    expect(text('Route lines show the selected day only.')).not.toBeNull();
    await fireEvent.press(screen.getByRole('radio', { name: 'Selected day' }));
    expect(mockMapProps!.lines).toHaveLength(2);

    await dayTab(/13 March/);
    expect(mockMapProps!.lines).toEqual([]);
    await dayTab(/12 March/);
    await press('Hide routes');
    expect(mockMapProps!.lines).toEqual([]);
    expect(routeMock).toHaveBeenCalledTimes(1);
  });
});

describe('late failures', () => {
  const lost = "Couldn't reach TripSync. Check your connection and try again.";

  it('of an abandoned calculation leave the newer one alone', async () => {
    const first = held();
    await open();
    await show();
    await act(async () => dropRoutes(client, 'user-1', 't1'));
    await dayTab(/13 March/);
    await dayTab(/12 March/);
    const second = held();
    await show();
    await first.fail();

    expect(text(lost)).toBeNull();
    expect(text('Calculating routes…')).not.toBeNull();
    await second.answer();
    expect(figures()).toHaveLength(2);
  });

  it.each([
    ['access was revoked', () => purgeTrip(client, 'user-1', 't1')],
    ['signing out', () => clearQueryClient(client)],
  ])('bring nothing back after %s', async (_, lose) => {
    const calculation = held();
    await open();
    await show();
    await act(async () => lose());
    await calculation.fail();

    expect(cachedDay()).toBeUndefined();
  });

  it.each(['session_changed', 'session_expired'] as const)(
    'say nothing of their own for %s, and do not stay busy',
    async (kind) => {
      routeMock.mockRejectedValueOnce(new ApiError(kind, 0, 'x'));
      await open();
      await show();

      expect(text('Calculating routes…')).toBeNull();
      expect(text('Routes not calculated.')).not.toBeNull();
      expect(text(/Couldn't|could not/i)).toBeNull();
    },
  );
});

describe('what was already calculated', () => {
  const calculatedThenDriving = async () => {
    await open();
    await show();
    await press('Travel mode from Alpha to Beta: Walking');
    await fireEvent.press(screen.getByLabelText('Driving from Alpha to Beta'));
    await advance(1000);
  };

  it.each([
    ['a 409', () => Promise.reject(http(409, 'itinerary_changed'))],
    [
      'an answer about another itinerary',
      async (_t: string, request: RouteRequest) => answerFor(request, { 0: { toVersion: 9 } }),
    ],
  ])('is dropped after %s', async (_, implementation) => {
    await calculatedThenDriving();
    expect(figures()).toHaveLength(1);
    routeMock.mockImplementationOnce(implementation);
    await update();
    await advance(0);

    expect(figures()).toHaveLength(0);
    expect(text('Routes:')).toBeNull();
  });

  it('stays after a failure that says nothing about the itinerary', async () => {
    await calculatedThenDriving();
    routeMock.mockRejectedValueOnce(new ApiError('timeout', 0, 'x'));
    await update();

    expect(figures()).toHaveLength(1);
    expect(text('Calculating the routes took too long. Try again.')).not.toBeNull();
  });

  it('drops an old failure once the itinerary is another', async () => {
    routeMock.mockRejectedValueOnce(new ApiError('timeout', 0, 'x'));
    await open();
    await show();
    expect(text('Calculating the routes took too long. Try again.')).not.toBeNull();
    onServer('beta', { place: at(38.8, -9) });
    await reread();

    expect(text('Calculating the routes took too long. Try again.')).toBeNull();
  });

  it('is not asked for again on focus, reconnection or coming back later', async () => {
    await open();
    await show();
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await jest.advanceTimersByTimeAsync(0);
    });
    await dayTab(/13 March/);
    await advance(10 * 60_000);
    await dayTab(/12 March/);
    await fireEvent.press(screen.getByRole('tab', { name: 'Overview' }));
    jest.setSystemTime(Date.now() + 25 * 60 * 60_000);
    await advance(60_000);
    await fireEvent.press(screen.getByRole('tab', { name: 'Itinerary' }));
    await reread();

    expect(figures()).toHaveLength(2);
    expect(routeMock).toHaveBeenCalledTimes(1);
  });

  it('is forgotten on rejoining the trip, and only for that account and trip', async () => {
    await open();
    await show();
    const others = [
      routeKeys.day('user-2', 't1', '2099-03-12'),
      routeKeys.day('user-1', 't2', '2099-03-12'),
    ];
    others.forEach((key) => client.setQueryData(key, { shown: true }));
    await act(async () => afterAccepted(client, 'user-1', 'inv-1', 't1'));

    expect(cachedDay()).toBeUndefined();
    others.forEach((key) => expect(client.getQueryData(key)).toBeDefined());
  });
});

describe('partial results and single legs', () => {
  it('shows the legs that worked beside the one that did not', async () => {
    routeMock.mockImplementation(async (_t, request: RouteRequest) =>
      answerFor(request, { 1: failed('NO_ROUTE') }),
    );
    await wide();
    await show();

    expect(figures()).toHaveLength(1);
    expect(mockMapProps!.lines!.map((l) => l.key)).toEqual(['alpha>beta']);
    expect(text('1 of 2 routes calculated.')).not.toBeNull();
    expect(screen.getAllByText('Routes:')).toHaveLength(2);
  });

  it.each(['PROVIDER_ERROR', 'BUSY', 'USER_LIMIT', 'DAILY_LIMIT'] as const)(
    'can ask again after %s',
    async (status) => {
      routeMock.mockImplementation(async (_t, request: RouteRequest) =>
        answerFor(request, { 0: failed(status) }),
      );
      await open();
      await show();

      expect(disabled('Update routes')).toBe(false);
      await update();
      expect(routeMock).toHaveBeenCalledTimes(2);
    },
  );

  it.each(['NO_ROUTE', 'TOO_FAR', 'MISSING_LOCATION'] as const)(
    'has nothing to ask again after %s',
    async (status) => {
      routeMock.mockImplementation(async (_t, request: RouteRequest) =>
        answerFor(request, { 0: failed(status) }),
      );
      await open();
      await show();

      expect(disabled('Update routes')).toBe(true);
    },
  );

  it('says that two places are the same', async () => {
    routeMock.mockImplementation(async (_t, request: RouteRequest) =>
      answerFor(request, { 0: { distanceMeters: 0, durationSeconds: 0, geometry: null } }),
    );
    await open();
    await show();

    expect(text('Same place')).not.toBeNull();
  });

  it('links to driving directions for a leg set to driving, and back to the day mode', async () => {
    const opened = jest.spyOn(Linking, 'openURL').mockImplementation(async () => {});
    await open();
    await show();
    for (const [from, to] of [
      ['Alpha', 'Beta'],
      ['Beta', 'Gamma'],
    ]) {
      await press(`Travel mode from ${from} to ${to}: Walking`);
      await fireEvent.press(screen.getByLabelText(`Driving from ${from} to ${to}`));
      await advance(1000);
    }
    await press('Directions in Google Maps from Alpha to Beta');
    await fireEvent.press(screen.getByLabelText('Driving in Google Maps from Alpha to Beta'));
    expect(opened.mock.calls[0][0]).toContain('travelmode=driving');

    await press('Travel mode from Alpha to Beta: Driving');
    await fireEvent.press(screen.getByLabelText("Use the day's mode (Walking)"));
    await advance(1000);
    await update();
    expect(routeMock.mock.calls[1][1].overrides).toEqual([
      { fromActivityId: 'beta', toActivityId: 'gamma', mode: 'DRIVE' },
    ]);
  });

  it('says nothing on the map once there is nothing to travel between', async () => {
    await wide();
    await show();
    server = [alpha, other];
    await reread();

    expect(text(/Routes out of date/)).toBeNull();
    expect(mockMapProps!.lines).toEqual([]);
  });

  it('shows the credits the server sent, and says on the map what is not drawn', async () => {
    const own = { text: 'Routing by someone', url: 'https://example.com/' };
    routeMock.mockImplementation(async (_t, request: RouteRequest) => ({
      ...answerFor(request),
      attribution: [own],
    }));
    await wide();
    await show();
    expect(screen.getAllByRole('link', { name: own.text })).toHaveLength(2);

    await press('Travel mode from Alpha to Beta: Walking');
    await fireEvent.press(screen.getByLabelText('Driving from Alpha to Beta'));
    await advance(1000);
    expect(text('Some routes out of date. Update them in the list.')).not.toBeNull();
    expect(mockMapProps!.lines!.map((l) => l.key)).toEqual(['beta>gamma']);

    onServer('beta', { place: at(38.8, -9) });
    await reread();
    expect(text('Routes out of date. Update them in the list.')).not.toBeNull();
  });
});

describe('after 24 hours', () => {
  const OLD = 'Routes over 24 hours old. Update to refresh.';
  const DAY = 24 * 60 * 60_000;
  /** Moves the clock, then lets the next look at it happen. */
  const later = async (ms: number) => {
    jest.setSystemTime(Date.now() + ms);
    await advance(60_000);
  };

  it('offers to update what is still shown, and asks only on the press', async () => {
    await open();
    await show();
    await later(DAY - 2 * 60_000);
    expect(text(OLD)).toBeNull();
    expect(disabled('Update routes')).toBe(true);

    await later(60_000);
    expect(text(OLD)).not.toBeNull();
    expect(figures()).toHaveLength(2);
    expect(disabled('Update routes')).toBe(false);
    expect(routeMock).toHaveBeenCalledTimes(1);

    await update();
    expect(text(OLD)).toBeNull();
    expect(disabled('Update routes')).toBe(true);
    expect(routeMock).toHaveBeenCalledTimes(2);

    // The new answer grows old in its turn.
    await later(DAY);
    expect(text(OLD)).not.toBeNull();
    expect(routeMock).toHaveBeenCalledTimes(2);
  });

  it('says so on showing them again, without asking', async () => {
    await open();
    await show();
    await press('Hide routes');
    await later(DAY);
    await show();
    await advance(0);

    expect(text(OLD)).not.toBeNull();
    expect(routeMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the old figures and the offer when the update fails', async () => {
    await open();
    await show();
    await later(DAY);
    routeMock.mockRejectedValueOnce(new ApiError('network', 0, 'x'));
    await update();

    expect(text(OLD)).not.toBeNull();
    expect(figures()).toHaveLength(2);
    expect(disabled('Update routes')).toBe(false);
  });

  it('says so under the map too', async () => {
    await wide();
    await show();
    await later(DAY);

    expect(text('Routes over 24 hours old. Update them in the list.')).not.toBeNull();
    expect(mockMapProps?.lines).toHaveLength(2);
  });
});

describe('compact rows', () => {
  const full = 'Not enough time: 5 min free, about 19 min needed';
  const warned = () =>
    routeMock.mockImplementation(async (_t, request: RouteRequest) =>
      answerFor(request, {
        0: {
          warning: { type: 'INSUFFICIENT_TIME', availableSeconds: 300, requiredSeconds: 1140 },
        },
      }),
    );

  it('says a warning in a few words, in full to a screen reader and on request', async () => {
    warned();
    await open();
    await show();

    expect(text('14 min short')).not.toBeNull();
    expect(text(full)).toBeNull();
    const warning = () => button(`14 min short. ${full}`);
    expect(warning().props.accessibilityState).toMatchObject({ expanded: false });
    await press(`14 min short. ${full}`);
    expect(text(full)).not.toBeNull();
    expect(warning().props.accessibilityState).toMatchObject({ expanded: true });
    await press(`14 min short. ${full}`);
    expect(text(full)).toBeNull();
  });

  it('offers Google Maps from one button, and only one menu of the list at a time', async () => {
    await open();
    await show();
    expect(screen.queryByText(/in Google Maps$/)).toBeNull();
    const mapsOf = 'Directions in Google Maps from Alpha to Beta';

    await press(mapsOf);
    expect(text('Walking in Google Maps')).not.toBeNull();
    expect(text('Public transport in Google Maps')).not.toBeNull();
    expect(button(mapsOf).props.accessibilityState).toMatchObject({ expanded: true });

    await press('Travel mode from Alpha to Beta: Walking');
    expect(text('Public transport in Google Maps')).toBeNull();
    expect(screen.getByLabelText('Driving from Alpha to Beta')).toBeTruthy();

    await press(mapsOf);
    expect(screen.queryByLabelText('Driving from Alpha to Beta')).toBeNull();
    await press(mapsOf);
    expect(text('Public transport in Google Maps')).toBeNull();
    expect(routeMock).toHaveBeenCalledTimes(1);
  });

  it('does not open the directions menu again when a removed place comes back', async () => {
    await open();
    await show();
    await press('Directions in Google Maps from Alpha to Beta');
    expect(text('Public transport in Google Maps')).not.toBeNull();

    onServer('beta', { place: null });
    await reread();
    expect(text('Public transport in Google Maps')).toBeNull();
    onServer('beta', { place: at(38.72, -9.13) });
    await reread();

    expect(button('Directions in Google Maps from Alpha to Beta')).toBeTruthy();
    expect(text('Public transport in Google Maps')).toBeNull();
  });

  it('keeps the menu button without figures, and has none without two places', async () => {
    routeMock.mockImplementation(async (_t, request: RouteRequest) =>
      answerFor(request, { 0: failed('NO_ROUTE'), 1: failed('MISSING_LOCATION') }),
    );
    server = [alpha, beta, off, { ...gamma, place: null }, other];
    await open();
    await show();

    expect(button('Directions in Google Maps from Alpha to Beta')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Directions in Google Maps from Beta to Gamma' }),
    ).toBeNull();
  });
});
