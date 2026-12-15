import { QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  renderRouter,
  screen,
  waitFor,
  within,
} from 'expo-router/testing-library';
import { router } from 'expo-router';
import { act } from 'react';
import { Dimensions, Platform, StyleSheet, Text, TextInput } from 'react-native';

import {
  createActivity,
  deleteActivity,
  listActivities,
  reorderActivities,
  updateActivity,
  type ActivityDto,
} from '@/api/activities';
import { ApiError } from '@/api/client';
import { leaveTrip, listMembers } from '@/api/collaboration';
import { searchPlaces } from '@/api/places';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { deleteTrip, getTrip, listTrips, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import TripActivityEdit from '@/app/(tabs)/trips/[id]/activities/[activityId]';
import TripActivityNew from '@/app/(tabs)/trips/[id]/activities/new';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import TripEdit from '@/app/(tabs)/trips/[id]/edit';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';

import { DISMISS_FALLBACK_MS } from '@/components/menu/AnchoredOverlay';
import { afterAccepted } from '@/features/invitations/invitationCache';
import { dropFromList } from '@/features/trips/tripCache';

import { MAX_CONTENT_WIDTH, WORKSPACE_MAX_WIDTH } from '@/theme';

import * as hrefs from './hrefs';
import { dropItinerary, itineraryKeys } from './itineraryCache';
import {
  ALREADY_DELETED_MESSAGE,
  CHANGED_WHILE_CHOOSING_MESSAGE,
  CONFLICT_MESSAGE,
  CONFLICT_NOT_RELOADED_MESSAGE,
  CREATE_UNCERTAIN_MESSAGE,
  CREATE_UNCERTAIN_NOT_RELOADED_MESSAGE,
  DELETE_UNCERTAIN_MESSAGE,
  LIMIT_MESSAGE,
  MISSING_MESSAGE,
  MOVE_CONFLICT_MESSAGE,
  MOVE_UNCERTAIN_MESSAGE,
  ORDER_CONFLICT_MESSAGE,
  ORDER_UNCERTAIN_MESSAGE,
  RELOAD_FAILED_MESSAGE,
  SAVE_UNCERTAIN_MESSAGE,
  SAVE_UNCERTAIN_NOT_RELOADED_MESSAGE,
  STATUS_CONFLICT_MESSAGE,
  STATUS_NOT_RELOADED_MESSAGE,
  STATUS_UNCERTAIN_MESSAGE,
} from './messages';
import { chooseAction } from '@/features/trips/menuActions.testkit';
import { currentSection, openSection } from '@/features/trips/sectionNav.testkit';

/**
 * Real expo-router, root navigator, trip stack, details page and activity dialogs. Only the
 * network (api/*), the session and the tab navigator (a plain Slot) are stand-ins.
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
const switchUser = (id: string) =>
  act(async () => {
    mockUserId = id;
    mockListeners.forEach((l) => l());
  });
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/places', () => ({ searchPlaces: jest.fn() }));
// The map renderer, off unless a test asks for it; what it was last given.
let mockMapSupported = false;
let mockMapProps: import('@/features/maps/types').TripMapProps | null = null;
let mockMapMounts = 0;
jest.mock('@/features/maps/TripMap', () => ({
  get mapSupported() {
    return mockMapSupported;
  },
  TripMap: (props: import('@/features/maps/types').TripMapProps) => {
    mockMapProps = props;
    const { createElement, useEffect } = jest.requireActual('react');
    useEffect(() => {
      mockMapMounts += 1;
    }, []);
    return createElement(jest.requireActual('react-native').View, { testID: 'trip-map' });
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
  createActivity: jest.fn(),
  updateActivity: jest.fn(),
  deleteActivity: jest.fn(),
  reorderActivities: jest.fn(),
}));

const getTripMock = getTrip as jest.Mock;
const membersMock = listMembers as jest.Mock;
const listMock = listActivities as jest.Mock;
const createMock = createActivity as jest.Mock;
const updateMock = updateActivity as jest.Mock;
const deleteMock = deleteActivity as jest.Mock;
const reorderMock = reorderActivities as jest.Mock;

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

const walk = activity('walk', 'Old town walk', { position: 1 });
const dinner = activity('dinner', 'Fado dinner', {
  category: 'FOOD_AND_DRINK',
  startTime: '22:00',
  endTime: '01:00',
  locationName: 'Alfama',
});
const breakfast = activity('breakfast', 'Breakfast', { startTime: '08:00' });
const idea = activity('idea', 'Surf lesson', { date: null });
const stray = activity('stray', 'Day trip to Sintra', { date: '2099-04-02' });

const http = (status: number, code?: string) => new ApiError('http', status, 'x', { code });
const net = () => new ApiError('network', 0, 'x');
const missing = () => http(404, 'activity_not_found');
const changed = () => http(409, 'activity_changed');

/** What the server holds: every read comes from here. */
let server: ActivityDto[] = [];
let tripGone = false;
const onServer = (id: string, patch: Partial<ActivityDto>) => {
  server = server.map((a) => (a.id === id ? { ...a, ...patch, version: a.version + 1 } : a));
  return server.find((a) => a.id === id) as ActivityDto;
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
const routes = {
  _layout: { default: Root, unstable_settings },
  '(auth)/_layout': slot,
  '(auth)/login': Stub,
  '(tabs)/_layout': slot,
  '(tabs)/index': Stub,
  '(tabs)/profile': Stub,
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/edit': TripEdit,
  '(tabs)/trips/[id]/activities/new': TripActivityNew,
  '(tabs)/trips/[id]/activities/[activityId]': TripActivityEdit,
};

beforeEach(() => {
  [getTripMock, listMock, createMock, updateMock, deleteMock, reorderMock].forEach((m) =>
    m.mockReset(),
  );
  membersMock.mockClear();
  (listTrips as jest.Mock).mockResolvedValue([]);
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  mockUserId = 'user-1';
  server = [walk, dinner, breakfast, idea, stray];
  tripGone = false;
  getTripMock.mockImplementation(async () => {
    if (tripGone) throw http(404);
    return trip;
  });
  listMock.mockImplementation(async () => {
    if (tripGone) throw http(404);
    return server;
  });
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
});

const ITINERARY = '/trips/t1?section=itinerary';
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.press(button(name));
const type = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const leave = (label: string) => fireEvent(screen.getByLabelText(label), 'blur');
const open = async (url = ITINERARY) => {
  await renderRouter(routes, { initialUrl: url });
  await screen.findByText('Unscheduled', { includeHiddenElements: true });
};
const actions = (title: string) => button(`Actions for ${title}`);
const queryActions = (title: string) =>
  screen.queryByRole('button', { name: `Actions for ${title}` });
/** Status is a group of the card's ⋯ menu (two presses to any status). */
const openStatus = (title: string) => press(`Actions for ${title}`);
const statusOption = (status: string, title: string) =>
  screen.getByLabelText(`${status}: ${title}`);
/** Chooses a status through the card's selector. */
const chooseStatus = async (status: string, title: string) => {
  await openStatus(title);
  await fireEvent.press(statusOption(status, title));
};
/** Picks Edit or Delete from the card's overflow menu. */
const menuAction = async (action: 'Edit' | 'Delete', title: string) => {
  await press(`Actions for ${title}`);
  await fireEvent.press(screen.getByLabelText(`${action} ${title}`));
  await menuGone();
};
/** On iOS, Edit and Delete run once the menu's Modal is gone (or after this long). */
const menuGone = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(DISMISS_FALLBACK_MS);
  });
const openEdit = async (title: string) => {
  await open();
  await menuAction('Edit', title);
  await screen.findByRole('header', { name: 'Edit activity' });
};
const openNew = async () => {
  await open();
  await press('Add activity to this day');
  await screen.findByLabelText('Title');
};
/**
 * Presses several times in one go, with no render in between: only a guard that holds at once (not a
 * button that turns disabled on the next render) can stop the second one.
 */
const pressAtOnce = async (...elements: ReturnType<typeof button>[]) => {
  const event = { currentTarget: 1, target: 1, nativeEvent: {}, stopPropagation: () => {} };
  await act(async () => {
    elements.forEach((element) => element.props.onClick(event));
  });
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}
const cached = (user = 'user-1') =>
  client.getQueryData<ActivityDto[]>(itineraryKeys.trip(user, 't1'));
/** The titles of a list, in order, read from each card's overflow button. */
const titlesIn = (name: string) =>
  within(screen.getByLabelText(name))
    .getAllByRole('button', { name: /^Actions for / })
    .map((node) => node.props.accessibilityLabel.replace(/^Actions for /, ''));

describe('sections', () => {
  it('starts on Overview, asking for no activities, and switches without new history', async () => {
    await renderRouter(routes, { initialUrl: '/trips/t1' });
    await waitFor(() => expect(currentSection()).toBe('Overview'));
    expect(screen.getByLabelText('Trip summary')).toBeTruthy();
    expect(listMock).not.toHaveBeenCalled();

    await openSection('Itinerary');
    expect(await screen.findByText('Unscheduled')).toBeTruthy();
    expect(screen).toHavePathnameWithParams('/trips/t1?section=itinerary');
    expect(screen.queryByLabelText('Trip summary')).toBeNull();
    expect(router.canGoBack()).toBe(false);
    expect(listMock).toHaveBeenCalledWith('t1', expect.anything(), 'user-1');

    await openSection('Overview');
    expect(screen.getByLabelText('Trip summary')).toBeTruthy();
    // The Overview is the trip's own address.
    expect(screen).toHavePathnameWithParams('/trips/t1');
    expect(screen.queryByText('Unscheduled')).toBeNull();
    expect(router.canGoBack()).toBe(false);
  });

  it('opens the itinerary directly, without loading the members', async () => {
    await open();
    expect(currentSection()).toBe('Itinerary');
    expect(membersMock).not.toHaveBeenCalled();
  });

  it('still opens and closes the Edit trip dialog from Overview', async () => {
    await renderRouter(routes, { initialUrl: '/trips/t1' });
    await screen.findByRole('button', { name: 'Trip actions' });
    await chooseAction('Edit trip');
    expect(screen).toHavePathname('/trips/t1/edit');
    await press('Close');
    expect(screen).toHavePathname('/trips/t1');
    expect(currentSection()).toBe('Overview');
  });
});

describe('itinerary screen', () => {
  it('shows the first day with timed activities in order, untimed apart', async () => {
    await open();
    expect(titlesIn('Timed activities')).toEqual(['Breakfast', 'Fado dinner']);
    expect(titlesIn('Activities without a time')).toEqual(['Old town walk']);
    expect(titlesIn('Unscheduled activities')).toEqual(['Surf lesson']);
    expect(titlesIn('Activities outside the trip dates')).toEqual(['Day trip to Sintra']);
    expect(screen.getByLabelText('From 22:00 to 01:00, ends next day')).toBeTruthy();
    expect(screen.getByText('next day')).toBeTruthy();
    expect(screen.getByText('Alfama')).toBeTruthy();
    expect(screen.getByText('Food and drink')).toBeTruthy();
    expect(screen.getByText('5 in trip')).toBeTruthy();
  });

  it('moves between days, keeping the day in the address', async () => {
    await open();
    await fireEvent.press(screen.getByRole('tab', { name: /13 March/ }));
    expect(screen).toHavePathnameWithParams('/trips/t1?section=itinerary&day=2099-03-13');
    expect(screen.getByText('Nothing planned for this day yet.')).toBeTruthy();
    expect(screen.queryByText('Fado dinner')).toBeNull();
    expect(router.canGoBack()).toBe(false);
    // Every day of the trip is in the strip.
    expect(screen.getAllByRole('tab', { name: /^Day \d/ })).toHaveLength(7);
  });

  it('tells a day of only cancelled activities from an empty one', async () => {
    server = [
      breakfast,
      activity('tour', 'Castle tour', { date: '2099-03-13', status: 'CANCELLED' }),
    ];
    await open();
    // In the strip: nothing is on the plan that day, and one was cancelled; an empty day says none.
    expect(screen.getByRole('tab', { name: /^Day 2, .*0 activities · 1 cancelled$/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Day 3, .*0 activities$/ })).toBeTruthy();

    await fireEvent.press(screen.getByRole('tab', { name: /13 March/ }));
    expect(screen.getByText('Everything planned for this day was cancelled.')).toBeTruthy();
    expect(screen.getByText('0 activities · 1 cancelled')).toBeTruthy();
    expect(screen.queryByText('Nothing planned for this day yet.')).toBeNull();
    // Kept, with its history, and no route tools or hint where routes are impossible.
    expect(screen.getByText('Castle tour')).toBeTruthy();
    expect(screen.queryByText(/Routes need two activities/)).toBeNull();
    expect(screen.queryByRole('button', { name: /routes/i })).toBeNull();

    await fireEvent.press(screen.getByRole('tab', { name: /14 March/ }));
    expect(screen.getByText('Nothing planned for this day yet.')).toBeTruthy();
    expect(screen.queryByText(/was cancelled/)).toBeNull();
  });

  it('counts the trip without its cancelled activities, and says how many were cancelled', async () => {
    server = [breakfast, walk, activity('x', 'Dropped', { status: 'CANCELLED' })];
    await open();
    expect(screen.getByText('2 in trip · 1 cancelled')).toBeTruthy();
  });

  it('shows empty sections, and no outside section when nothing is outside', async () => {
    server = [];
    await open();
    expect(screen.getByText('Nothing planned for this day yet.')).toBeTruthy();
    expect(screen.getByText('Ideas without a day yet will appear here.')).toBeTruthy();
    expect(screen.queryByText('Outside trip dates')).toBeNull();
  });

  it('shows loading, then an error that can be retried', async () => {
    let fail: (error: Error) => void = () => {};
    listMock.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    await renderRouter(routes, { initialUrl: ITINERARY });
    expect(await screen.findByText('Loading itinerary')).toBeTruthy();
    await act(async () => fail(http(500)));
    expect(await screen.findByText('Could not load the itinerary')).toBeTruthy();
    await press('Try again');
    expect(await screen.findByText('Old town walk')).toBeTruthy();
  });

  it('says so when a reload fails, keeping what was shown', async () => {
    await open();
    listMock.mockRejectedValue(http(500));
    await press('Reload itinerary');
    expect(
      await screen.findByText("Showing the saved itinerary. We couldn't refresh it."),
    ).toBeTruthy();
    expect(screen.getByText('Old town walk')).toBeTruthy();
  });
});

describe('accessibility of the itinerary and its form', () => {
  it('reads again from the "Try again" of the saved-itinerary banner', async () => {
    await open();
    // Every attempt: the client itself tries a failed read again.
    listMock.mockRejectedValue(net());
    await press('Reload itinerary');
    await screen.findByText("Showing the saved itinerary. We couldn't refresh it.");
    listMock.mockClear();
    listMock.mockResolvedValue(server);

    await press('Try again');
    await waitFor(() =>
      expect(screen.queryByText("Showing the saved itinerary. We couldn't refresh it.")).toBeNull(),
    );
    expect(listMock).toHaveBeenCalledTimes(1);
  });

  it('names the day panel after the selected day tab', async () => {
    await open();
    const tab = screen.getByRole('tab', { selected: true, name: /^Day 1,/ });
    const panel = screen.container.queryAll((node) => node.props.id === tab.props['aria-controls']);
    expect(tab.props['aria-controls']).toEqual(expect.any(String));
    expect(panel).toHaveLength(1);
    expect(panel[0].props.role).toBe('tabpanel');
    expect(panel[0].props['aria-labelledby']).toBe(tab.props.id);
  });

  it.each([
    ['choosing a day', () => press(/^Friday 13 March 2099/)],
    ['closing it', () => press('Close calendar')],
  ])('returns the focus to the date field after %s in the calendar', async (_, close) => {
    const os = Platform.OS;
    await openNew();
    Platform.OS = 'web';
    try {
      await press('Open calendar for date');
      const focus = jest.spyOn(TextInput.prototype as unknown as { focus: () => void }, 'focus');
      focus.mockClear();
      await close();
      expect(screen.queryByLabelText('Calendar for date')).toBeNull();
      expect(
        focus.mock.contexts.map(
          (node) =>
            (node as unknown as { props: { accessibilityLabel: string } }).props.accessibilityLabel,
        ),
      ).toEqual(['Date']);
    } finally {
      jest.restoreAllMocks();
      Platform.OS = os;
    }
  });
});

describe('create', () => {
  it('preselects the day, sends the body once and shows the new activity', async () => {
    createMock.mockImplementation(async () => {
      const made = activity('new', 'Museum', { startTime: '10:00' });
      server = [...server, made];
      return made;
    });
    await openNew();
    expect(screen.getByLabelText('Date').props.value).toBe('2099-03-12');
    expect(screen.getByRole('radio', { name: 'Other', checked: true })).toBeTruthy();
    await type('Title', 'Museum');
    await type('Start time (optional)', '1000');
    await press('Add activity');
    await waitFor(() => expect(screen).toHavePathnameWithParams(`${ITINERARY}&day=2099-03-12`));
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock).toHaveBeenCalledWith(
      't1',
      { title: 'Museum', category: 'OTHER', date: '2099-03-12', startTime: '10:00' },
      'user-1',
    );
    expect(await screen.findByRole('button', { name: 'Actions for Museum' })).toBeTruthy();
  });

  it('starts unscheduled from the unscheduled section, with no time fields', async () => {
    createMock.mockResolvedValue(activity('new', 'Idea', { date: null }));
    await open();
    await press('Add unscheduled activity');
    expect(await screen.findByRole('radio', { name: 'Unscheduled', checked: true })).toBeTruthy();
    expect(screen.queryByLabelText('Start time (optional)')).toBeNull();
    await type('Title', 'Idea');
    await press('Add activity');
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    expect(createMock.mock.calls[0][1]).toEqual({ title: 'Idea', category: 'OTHER' });
  });

  it('validates before sending and marks an overnight end', async () => {
    await openNew();
    await press('Add activity');
    expect(screen.getByText('Enter a title.')).toBeTruthy();
    await type('Title', 'Night');
    await type('End time (optional)', '01:00');
    await press('Add activity');
    expect(screen.getByText('Add a start time first.')).toBeTruthy();
    await type('Start time (optional)', '23:00');
    await leave('Start time (optional)');
    expect(screen.getByText('Ends the next day')).toBeTruthy();
    await type('Date', '2099-03-20');
    await press('Add activity');
    expect(
      screen.getByText('Choose a date within the trip (2099-03-12 to 2099-03-18).'),
    ).toBeTruthy();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('puts server field errors on their fields and keeps what was typed', async () => {
    createMock.mockRejectedValue(
      new ApiError('http', 400, 'x', {
        fieldErrors: [{ field: 'date', message: 'must be within the trip dates' }],
      }),
    );
    await openNew();
    await type('Title', 'Museum');
    await press('Add activity');
    expect(await screen.findByText('Date must be within the trip dates.')).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('Museum');
  });

  it('sends one request however often it is pressed', async () => {
    const answer = deferred<ActivityDto>();
    createMock.mockReturnValue(answer.promise);
    await openNew();
    await type('Title', 'Museum');
    const add = button('Add activity');
    await pressAtOnce(add, add, add);
    expect(createMock).toHaveBeenCalledTimes(1);
    await act(async () => answer.resolve(activity('new', 'Museum')));
    await waitFor(() => expect(screen).toHavePathname('/trips/t1'));
  });

  it('explains the activity limit and keeps the text', async () => {
    createMock.mockRejectedValue(http(409, 'activity_limit_reached'));
    await openNew();
    await type('Title', 'Museum');
    const reads = listMock.mock.calls.length;
    await press('Add activity');
    expect(await screen.findByText(LIMIT_MESSAGE)).toBeTruthy();
    expect(listMock.mock.calls.length).toBeGreaterThan(reads);
    expect(screen.getByLabelText('Title').props.value).toBe('Museum');
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('a trip 404 on create is lost access, with the text kept', async () => {
    createMock.mockImplementation(async () => {
      tripGone = true;
      throw http(404);
    });
    await openNew();
    await type('Title', 'Museum');
    await press('Add activity');
    expect(await screen.findByRole('button', { name: 'Back to My Trips' })).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('Museum');
    await waitFor(() => expect(cached()).toBeUndefined());
  });

  it.each([
    ['reloads', false, CREATE_UNCERTAIN_MESSAGE],
    ['cannot reload', true, CREATE_UNCERTAIN_NOT_RELOADED_MESSAGE],
  ])(
    'after an unclear result it %s, never repeats, and asks before adding again',
    async (_name, readFails, message) => {
      createMock.mockRejectedValue(net());
      await openNew();
      await type('Title', 'Museum');
      // The same title showing up proves nothing and is never claimed as success.
      server = [...server, activity('x', 'Museum')];
      if (readFails) listMock.mockRejectedValue(net());
      const reads = listMock.mock.calls.length;
      await press('Add activity');
      expect(await screen.findByText(message)).toBeTruthy();
      expect(listMock.mock.calls.length).toBeGreaterThan(reads);
      expect(createMock).toHaveBeenCalledTimes(1);
      expect(screen).toHavePathname('/trips/t1/activities/new');
      expect(screen.getByLabelText('Title').props.value).toBe('Museum');

      await press('Add again');
      await press('Keep editing');
      expect(createMock).toHaveBeenCalledTimes(1);
      await press('Add again');
      await fireEvent.press(screen.getAllByRole('button', { name: 'Add again' }).at(-1)!);
      await waitFor(() => expect(createMock).toHaveBeenCalledTimes(2));
    },
  );

  it('asks before throwing away typed input', async () => {
    await openNew();
    await type('Title', 'Museum');
    await press('Cancel');
    expect(screen.getByText('Discard this activity?')).toBeTruthy();
    await press('Discard changes');
    await waitFor(() => expect(screen).toHavePathname('/trips/t1'));
    expect(createMock).not.toHaveBeenCalled();
  });

  it('closes a dialog opened by its address onto the itinerary', async () => {
    await renderRouter(routes, { initialUrl: '/trips/t1/activities/new?day=2099-03-14' });
    await screen.findByLabelText('Title');
    await press('Cancel');
    await waitFor(() => expect(screen).toHavePathnameWithParams(`${ITINERARY}&day=2099-03-14`));
    expect(router.canGoBack()).toBe(false);
  });
});

describe('edit', () => {
  it('sends only the changed fields with the version', async () => {
    updateMock.mockImplementation(async () => onServer('dinner', { title: 'Dinner' }));
    await openEdit('Fado dinner');
    expect(button('Save changes').props.accessibilityState.disabled).toBe(true);
    await type('Title', 'Dinner');
    await type('Location name (optional)', '');
    await press('Save changes');
    await waitFor(() => expect(screen).toHavePathname('/trips/t1'));
    expect(updateMock).toHaveBeenCalledWith(
      't1',
      'dinner',
      { title: 'Dinner', locationName: null, version: 0 },
      'user-1',
    );
    expect(await screen.findByRole('button', { name: 'Actions for Dinner' })).toBeTruthy();
  });

  const pin = {
    latitude: 38.711,
    longitude: -9.13,
    source: 'GEOAPIFY' as const,
    placeId: 'p1',
    attribution: null,
  };

  it('leaves a place out of an edit of other fields', async () => {
    onServer('dinner', { place: pin });
    updateMock.mockImplementation(async () => onServer('dinner', { title: 'Dinner' }));
    await openEdit('Fado dinner');
    await type('Title', 'Dinner');
    await press('Save changes');
    await waitFor(() => expect(screen).toHavePathname('/trips/t1'));
    expect(updateMock.mock.calls[0][2]).toStrictEqual({ title: 'Dinner', version: 1 });
    expect(cached()?.find((a) => a.id === 'dinner')?.place).toEqual(pin);
  });

  it('recognises an unanswered address save that dropped the place', async () => {
    onServer('dinner', { address: 'Rua Velha', place: pin });
    updateMock.mockImplementation(async () => {
      onServer('dinner', { address: 'Rua Nova', place: null });
      throw net();
    });
    await openEdit('Fado dinner');
    await type('Address (optional)', 'Rua Nova');
    await press('Save changes');
    await waitFor(() => expect(screen).toHavePathname('/trips/t1'));
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][2]).toStrictEqual({
      address: 'Rua Nova',
      place: null,
      version: 1,
    });
  });

  it('after a conflict over a place set elsewhere, sends the typed change and no place', async () => {
    updateMock.mockImplementationOnce(async () => {
      onServer('dinner', { place: pin });
      throw changed();
    });
    updateMock.mockImplementation(async () => onServer('dinner', { title: 'Dinner' }));
    await openEdit('Fado dinner');
    await type('Title', 'Dinner');
    await press('Save changes');
    expect(await screen.findByText(CONFLICT_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('Dinner');
    // Nothing visible changes (only the place did): let the read reach the form before saving.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    await press('Save changes');
    await waitFor(() => expect(screen).toHavePathname('/trips/t1'));
    expect(updateMock.mock.calls[1][2]).toStrictEqual({ title: 'Dinner', version: 1 });
    expect(cached()?.find((a) => a.id === 'dinner')?.place).toEqual(pin);
  });

  it('confirms before unscheduling a timed activity, then clears the times', async () => {
    updateMock.mockResolvedValue({ ...dinner, date: null, startTime: null, endTime: null });
    await openEdit('Fado dinner');
    await fireEvent.press(screen.getByRole('radio', { name: 'Unscheduled' }));
    await press('Save changes');
    expect(screen.getByText('Remove the times?')).toBeTruthy();
    await press('Keep editing');
    expect(updateMock).not.toHaveBeenCalled();
    await press('Save changes');
    await press('Remove times');
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock.mock.calls[0][2]).toEqual({
      date: null,
      startTime: null,
      endTime: null,
      version: 0,
    });
  });

  it('keeps an out-of-range date when editing text, and can reschedule it', async () => {
    updateMock.mockImplementation(async (_t, _a, input) => onServer('stray', input));
    await openEdit('Day trip to Sintra');
    expect(
      screen.getByText(
        'This date is outside the trip. You can keep it, or choose a day of the trip.',
      ),
    ).toBeTruthy();
    await type('Date', '2099-03-15');
    await press('Save changes');
    await waitFor(() => expect(screen).toHavePathnameWithParams(`${ITINERARY}&day=2099-03-15`));
    expect(updateMock.mock.calls[0][2]).toMatchObject({ date: '2099-03-15', version: 0 });
  });

  it('on a conflict keeps typed text, shows the other change and saves only on a new press', async () => {
    updateMock.mockImplementationOnce(async () => {
      onServer('dinner', { title: 'Their title', address: 'Rua Nova 1' });
      throw changed();
    });
    await openEdit('Fado dinner');
    await type('Title', 'My title');
    await press('Save changes');
    expect(await screen.findByText(CONFLICT_MESSAGE)).toBeTruthy();
    expect(await screen.findByText('Title is now "Their title".')).toBeTruthy();
    expect(screen.getByText('Updated from the server: Address.')).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('My title');
    expect(screen.getByLabelText('Address (optional)').props.value).toBe('Rua Nova 1');
    expect(updateMock).toHaveBeenCalledTimes(1);

    updateMock.mockImplementationOnce(async (_t, _a, input) => onServer('dinner', input));
    await press('Save changes');
    await waitFor(() => expect(screen).toHavePathname('/trips/t1'));
    // Only the user's own change, on the new version: the other member's address is not resent.
    expect(updateMock.mock.calls[1][2]).toEqual({ title: 'My title', version: 1 });
  });

  it('a newer version read in the background is announced, never silently overwritten', async () => {
    await openEdit('Fado dinner');
    await type('Title', 'My title');
    onServer('dinner', { title: 'Their title' });
    await act(async () => {
      await client.refetchQueries({ queryKey: itineraryKeys.trip('user-1', 't1') });
    });
    expect(await screen.findByText('Someone else changed this activity.')).toBeTruthy();
    expect(screen.queryByText('Title is now "Their title".')).toBeNull();
    await press('Show changes');
    expect(await screen.findByText('Title is now "Their title".')).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('My title');
    expect(updateMock).not.toHaveBeenCalled();
    updateMock.mockImplementation(async (_t, _a, input) => onServer('dinner', input));
    await press('Save changes');
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock.mock.calls[0][2]).toEqual({ title: 'My title', version: 1 });
  });

  it('keeps a typed time, and its day, when the activity was unscheduled elsewhere', async () => {
    await openEdit('Fado dinner');
    await type('Start time (optional)', '21:00');
    onServer('dinner', { date: null, startTime: null, endTime: null });
    await act(async () => {
      await client.refetchQueries({ queryKey: itineraryKeys.trip('user-1', 't1') });
    });
    expect(await screen.findByText('Someone else changed this activity.')).toBeTruthy();
    await press('Show changes');
    expect(await screen.findByText('Date is now Unscheduled.')).toBeTruthy();
    expect(screen.getByLabelText('Date').props.value).toBe('2099-03-12');
    expect(screen.getByLabelText('Start time (optional)').props.value).toBe('21:00');
    updateMock.mockImplementation(async (_t, _a, input) => onServer('dinner', input));
    await press('Save changes');
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock.mock.calls[0][2]).toEqual({
      date: '2099-03-12',
      startTime: '21:00',
      version: 1,
    });
  });

  it('quotes only the start of a long text another member saved', async () => {
    await openEdit('Fado dinner');
    await type('Description (optional)', 'Mine');
    onServer('dinner', { description: 'y'.repeat(2000) });
    await act(async () => {
      await client.refetchQueries({ queryKey: itineraryKeys.trip('user-1', 't1') });
    });
    expect(await screen.findByText('Someone else changed this activity.')).toBeTruthy();
    await press('Show changes');
    expect(await screen.findByText(`Description is now "${'y'.repeat(80)}…".`)).toBeTruthy();
  });

  it.each([
    ['a conflict', changed(), CONFLICT_NOT_RELOADED_MESSAGE],
    ['an unclear save', net(), SAVE_UNCERTAIN_NOT_RELOADED_MESSAGE],
  ])('offers a reload when %s cannot be read back', async (_name, error, message) => {
    updateMock.mockRejectedValue(error);
    await openEdit('Fado dinner');
    await type('Title', 'My title');
    listMock.mockRejectedValue(net());
    await press('Save changes');
    expect(await screen.findByText(message)).toBeTruthy();
    await press('Reload activity');
    expect(await screen.findByText(RELOAD_FAILED_MESSAGE)).toBeTruthy();

    onServer('dinner', { address: 'Rua Nova 1' });
    listMock.mockImplementation(async () => server);
    await press('Reload activity');
    await waitFor(() =>
      expect(screen.getByLabelText('Address (optional)').props.value).toBe('Rua Nova 1'),
    );
    expect(screen.getByLabelText('Title').props.value).toBe('My title');
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('does not take a partly applied change for a saved one', async () => {
    updateMock.mockImplementation(async (_t, _a, input) => {
      onServer('dinner', { title: input.title });
      throw net();
    });
    await openEdit('Fado dinner');
    await type('Title', 'My title');
    await type('Location name (optional)', 'Chiado');
    await press('Save changes');
    expect(await screen.findByText(SAVE_UNCERTAIN_MESSAGE)).toBeTruthy();
    expect(screen).toHavePathname('/trips/t1/activities/dinner');
    expect(screen.getByLabelText('Location name (optional)').props.value).toBe('Chiado');
  });

  it('says deleted when an unclear save finds the activity gone', async () => {
    updateMock.mockImplementation(async () => {
      server = server.filter((a) => a.id !== 'dinner');
      throw net();
    });
    await openEdit('Fado dinner');
    await type('Title', 'My title');
    await press('Save changes');
    expect(await screen.findByText(MISSING_MESSAGE)).toBeTruthy();
  });

  it('validates an edit before sending', async () => {
    await openEdit('Fado dinner');
    await type('Title', '  ');
    await press('Save changes');
    expect(screen.getByText('Enter a title.')).toBeTruthy();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('asks once and sends once when Save is pressed twice before the question', async () => {
    const answer = deferred<ActivityDto>();
    updateMock.mockReturnValue(answer.promise);
    await openEdit('Fado dinner');
    await fireEvent.press(screen.getByRole('radio', { name: 'Unscheduled' }));
    const save = button('Save changes');
    await pressAtOnce(save, save);
    expect(screen.getAllByText('Remove the times?')).toHaveLength(1);
    await press('Remove times');
    expect(screen.queryByText('Remove the times?')).toBeNull();
    expect(updateMock).toHaveBeenCalledTimes(1);
    await act(async () => answer.resolve({ ...dinner, date: null, version: 1 }));
    await waitFor(() => expect(screen).toHavePathname('/trips/t1'));
  });

  it('does not send a second write of an activity that already has one running', async () => {
    const answer = deferred<ActivityDto>();
    updateMock.mockReturnValue(answer.promise);
    await open();
    await chooseStatus('Completed', 'Fado dinner');
    await act(async () => router.push('/trips/t1/activities/dinner'));
    await screen.findByRole('header', { name: 'Edit activity' });
    await type('Title', 'My title');
    await press('Save changes');
    expect(updateMock).toHaveBeenCalledTimes(1);
    await act(async () => answer.resolve(onServer('dinner', { status: 'COMPLETED' })));
  });

  it('stops asking and forgets the data when its own read finds the trip gone', async () => {
    await openEdit('Fado dinner');
    tripGone = true;
    await act(async () => {
      await client.refetchQueries({ queryKey: itineraryKeys.trip('user-1', 't1') });
    });
    expect(await screen.findByRole('button', { name: 'Back to My Trips' })).toBeTruthy();
    await waitFor(() => expect(cached()).toBeUndefined());
  });

  it('offers a retry, not endless loading, when a refresh fails for an unknown activity', async () => {
    client.setQueryData(itineraryKeys.trip('user-1', 't1'), [walk]);
    listMock.mockRejectedValue(http(500));
    await renderRouter(routes, { initialUrl: '/trips/t1/activities/dinner' });
    expect(await screen.findByText('Could not load this activity')).toBeTruthy();
    listMock.mockImplementation(async () => server);
    await press('Try again');
    expect(await screen.findByLabelText('Title')).toBeTruthy();
  });

  it('closes after an unclear result only when the server shows the changes', async () => {
    updateMock.mockImplementation(async (_t, _a, input) => {
      onServer('dinner', { title: input.title });
      throw net();
    });
    await openEdit('Fado dinner');
    await type('Title', 'My title');
    await press('Save changes');
    await waitFor(() => expect(screen).toHavePathname('/trips/t1'));
    expect(await screen.findByText('The activity now shows your changes')).toBeTruthy();
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('stays after an unclear result the server does not reflect', async () => {
    updateMock.mockRejectedValue(net());
    await openEdit('Fado dinner');
    await type('Title', 'My title');
    await press('Save changes');
    expect(await screen.findByText(SAVE_UNCERTAIN_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('My title');
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('says the activity was deleted and keeps the text', async () => {
    updateMock.mockImplementation(async () => {
      server = server.filter((a) => a.id !== 'dinner');
      throw missing();
    });
    await openEdit('Fado dinner');
    await type('Title', 'My title');
    await press('Save changes');
    expect(await screen.findByText(MISSING_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('My title');
    expect(button('Save changes').props.accessibilityState.disabled).toBe(true);
    expect(screen.queryByText('Trip not found')).toBeNull();
  });

  it('answers an address of an activity that is not there', async () => {
    await renderRouter(routes, { initialUrl: '/trips/t1/activities/nope' });
    expect(await screen.findByText('Activity not found')).toBeTruthy();
  });
});

describe('status and delete', () => {
  it('changes status with the version and keeps the activity in place', async () => {
    updateMock.mockImplementation(async (_t, _a, input) =>
      onServer('breakfast', { status: input.status }),
    );
    await open();
    await chooseStatus('Completed', 'Breakfast');
    expect(
      await screen.findByRole('checkbox', { name: 'Mark Breakfast as completed', checked: true }),
    ).toBeTruthy();
    // The ticked box says it: no "Completed" chip as well.
    expect(screen.queryByText('Completed')).toBeNull();
    expect(updateMock).toHaveBeenCalledWith(
      't1',
      'breakfast',
      { status: 'COMPLETED', version: 0 },
      'user-1',
    );
    expect(titlesIn('Timed activities')).toEqual(['Breakfast', 'Fado dinner']);
  });

  it('sends one status write at a time per activity, and shows it is saving', async () => {
    const answer = deferred<ActivityDto>();
    updateMock.mockReturnValue(answer.promise);
    await open();
    await openStatus('Breakfast');
    await pressAtOnce(
      statusOption('Completed', 'Breakfast'),
      statusOption('Cancelled', 'Breakfast'),
    );
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(await screen.findByLabelText('Saving Breakfast')).toBeTruthy();
    expect(actions('Breakfast').props.accessibilityState.disabled).toBe(true);
    // Nothing is shown as changed before the server says so.
    const done = screen.getByRole('checkbox', { name: 'Mark Breakfast as completed' });
    expect(done.props.accessibilityState).toMatchObject({
      checked: false,
      disabled: true,
      busy: true,
    });
    await fireEvent.press(done);
    expect(updateMock).toHaveBeenCalledTimes(1);
    // Another activity is not held back.
    expect(actions('Fado dinner').props.accessibilityState.disabled).toBe(false);
    await chooseStatus('Completed', 'Fado dinner');
    expect(updateMock).toHaveBeenCalledTimes(2);
    await act(async () => answer.resolve(onServer('breakfast', { status: 'COMPLETED' })));
    await waitFor(() => expect(actions('Breakfast').props.accessibilityState.disabled).toBe(false));
    expect(screen.queryByLabelText('Saving Breakfast')).toBeNull();
  });

  const onWeb = async (run: () => Promise<void>) => {
    const os = Platform.OS;
    Platform.OS = 'web';
    try {
      await run();
    } finally {
      Platform.OS = os;
    }
  };
  const key = (element: ReturnType<typeof button>, name: string) =>
    fireEvent(element, 'keyDown', {
      nativeEvent: { key: name },
      preventDefault: () => {},
      stopPropagation: () => {},
    });

  it('chooses a status with Space and closes a menu with Escape on the web', () =>
    onWeb(async () => {
      updateMock.mockResolvedValue({ ...breakfast, status: 'CANCELLED', version: 1 });
      await open();
      await openStatus('Breakfast');
      expect(screen.getByLabelText('Planned: Breakfast')).toBeTruthy();
      await key(statusOption('Planned', 'Breakfast'), 'Escape');
      expect(screen.queryByLabelText('Planned: Breakfast')).toBeNull();
      expect(screen.queryByLabelText('Cancelled: Breakfast')).toBeNull();
      expect(updateMock).not.toHaveBeenCalled();

      await openStatus('Breakfast');
      await key(statusOption('Cancelled', 'Breakfast'), ' ');
      await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
      expect(updateMock.mock.calls[0][2]).toEqual({ status: 'CANCELLED', version: 0 });
    }));

  it('closes a menu on Tab', () =>
    onWeb(async () => {
      await open();
      await press('Actions for Breakfast');
      await key(screen.getByLabelText('Edit Breakfast'), 'Tab');
      expect(screen.queryByLabelText('Edit Breakfast')).toBeNull();
    }));

  it('shows the actions only in the menu, which the button opens and closes', async () => {
    await open();
    expect(screen.queryByLabelText('Edit Breakfast')).toBeNull();
    expect(screen.queryByLabelText('Delete Breakfast')).toBeNull();
    await press('Actions for Breakfast');
    expect(actions('Breakfast').props.accessibilityState.expanded).toBe(true);
    expect(screen.getByLabelText('Delete Breakfast')).toBeTruthy();
    await press('Actions for Breakfast');
    expect(screen.queryByLabelText('Delete Breakfast')).toBeNull();
    expect(deleteMock).not.toHaveBeenCalled();
  });

  // The section tabs of wide screens (phones have the trip's bar of buttons instead).
  it('selects a tab and a form choice with Space on the web', () =>
    onWeb(async () => {
      const window = Dimensions.get('window');
      Dimensions.set({ window: { ...window, width: 1280 } });
      try {
        await open();
        await spaceOnTabs();
      } finally {
        Dimensions.set({ window });
      }
    }));
  const spaceOnTabs = async () => {
    await key(screen.getByRole('tab', { name: 'Overview' }), ' ');
    expect(currentSection()).toBe('Overview');
    await key(screen.getByRole('tab', { name: 'Itinerary' }), ' ');
    await press('Add activity to this day');
    await screen.findByLabelText('Title');
    await key(screen.getByRole('radio', { name: 'Unscheduled' }), ' ');
    expect(screen.getByRole('radio', { name: 'Unscheduled', checked: true })).toBeTruthy();
  };

  it('asks once and deletes once when Delete is pressed twice', async () => {
    deleteMock.mockResolvedValue(undefined);
    await open();
    await press('Actions for Breakfast');
    const remove = screen.getByLabelText('Delete Breakfast') as ReturnType<typeof button>;
    await pressAtOnce(remove, remove);
    await menuGone();
    expect(screen.getAllByText('Delete this activity?')).toHaveLength(1);
    await press('Delete activity');
    expect(screen.queryByText('Delete this activity?')).toBeNull();
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('a reload that is running ignores another press', async () => {
    await open();
    const slow = deferred<ActivityDto[]>();
    listMock.mockReturnValueOnce(slow.promise);
    await press('Reload itinerary');
    await waitFor(() =>
      expect(button('Reload itinerary').props.accessibilityState.busy).toBe(true),
    );
    const reads = listMock.mock.calls.length;
    await pressAtOnce(button('Reload itinerary'));
    expect(listMock).toHaveBeenCalledTimes(reads);
    await act(async () => slow.resolve(server));
  });

  it('a busy card ignores presses, and is free again after a failure', async () => {
    const answer = deferred<ActivityDto>();
    updateMock.mockReturnValue(answer.promise);
    await open();
    await chooseStatus('Completed', 'Breakfast');
    await screen.findByLabelText('Saving Breakfast');
    await press('Actions for Breakfast');
    await openStatus('Breakfast');
    expect(screen.queryByLabelText('Delete Breakfast')).toBeNull();
    expect(screen.queryByLabelText('Cancelled: Breakfast')).toBeNull();
    await act(async () => answer.reject(changed()));
    await waitFor(() => expect(screen.queryByLabelText('Saving Breakfast')).toBeNull());
    expect(actions('Breakfast').props.accessibilityState.disabled).toBe(false);
  });

  const openMenus = () => screen.queryAllByTestId('menu-modal');

  it('floats the options outside the card, with the current status marked', async () => {
    await open();
    await openStatus('Breakfast');
    const overlay = within(screen.getByTestId('menu-modal'));
    expect(overlay.getByRole('radio', { name: 'Planned: Breakfast', checked: true })).toBeTruthy();
    expect(
      overlay.getByRole('radio', { name: 'Completed: Breakfast', checked: false }),
    ).toBeTruthy();
  });

  it('has only one menu open at a time', async () => {
    await open();
    await openStatus('Breakfast');
    await press('Actions for Fado dinner');
    expect(openMenus()).toHaveLength(1);
    expect(screen.queryByLabelText('Planned: Breakfast')).toBeNull();
    expect(screen.getByLabelText('Edit Fado dinner')).toBeTruthy();
    expect(actions('Breakfast').props.accessibilityState.expanded).toBe(false);
  });

  it('completes a planned activity with one press, and plans it again with another', async () => {
    updateMock.mockImplementation(async (_t, _a, input) =>
      onServer('breakfast', { status: input.status }),
    );
    await open();
    // Planned says nothing: no chip, only the box to tick off.
    expect(screen.queryByText('Planned')).toBeNull();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Mark Breakfast as completed' }));
    expect(updateMock.mock.calls[0][2]).toEqual({ status: 'COMPLETED', version: 0 });
    const done = await screen.findByRole('checkbox', {
      name: 'Mark Breakfast as completed',
      checked: true,
    });
    await fireEvent.press(done);
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(2));
    expect(updateMock.mock.calls[1][2]).toMatchObject({ status: 'PLANNED' });
  });

  it('cancels from the menu in two presses; a cancelled one has no box, and can be restored', async () => {
    updateMock.mockImplementation(async (_t, _a, input) =>
      onServer('breakfast', { status: input.status }),
    );
    await open();
    await chooseStatus('Cancelled', 'Breakfast');
    expect(updateMock.mock.calls[0][2]).toEqual({ status: 'CANCELLED', version: 0 });
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: 'Mark Breakfast as completed' })).toBeNull(),
    );
    expect(screen.getByText('Cancelled')).toBeTruthy();
    await chooseStatus('Planned', 'Breakfast');
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(2));
    expect(updateMock.mock.calls[1][2]).toMatchObject({ status: 'PLANNED' });
  });

  it('keeps the status choices in their own group of the menu, after the actions', async () => {
    await open();
    await openStatus('Breakfast');
    const overlay = within(screen.getByTestId('menu-modal'));
    const names = overlay
      .getAllByRole(/^(menuitem|radio)$/)
      .map((item) => item.props.accessibilityLabel as string);
    expect(names.indexOf('Edit Breakfast')).toBe(0);
    expect(names.slice(-4)).toEqual([
      'Planned: Breakfast',
      'Completed: Breakfast',
      'Cancelled: Breakfast',
      'Delete Breakfast',
    ]);
    // Seen, not read: each option's own name says what it is about.
    expect(overlay.getByText('Status', { includeHiddenElements: true })).toBeTruthy();
  });

  it('Android Back closes the menu and stays on the itinerary', async () => {
    await open();
    await press('Actions for Breakfast');
    await fireEvent(screen.getByTestId('menu-modal'), 'requestClose');
    expect(openMenus()).toHaveLength(0);
    expect(screen).toHavePathnameWithParams(ITINERARY);
    expect(updateMock).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('closes the menu when another section is shown, and does not bring it back', async () => {
    await open();
    await openStatus('Breakfast');
    await act(async () => router.setParams({ section: 'overview' }));
    expect(openMenus()).toHaveLength(0);
    await act(async () => router.setParams({ section: 'itinerary' }));
    expect(openMenus()).toHaveLength(0);
  });

  it('closes the menu when its activity disappears', async () => {
    await open();
    await openStatus('Breakfast');
    server = server.filter((a) => a.id !== 'breakfast');
    await act(async () => {
      await client.refetchQueries({ queryKey: itineraryKeys.trip('user-1', 't1') });
    });
    await waitFor(() => expect(openMenus()).toHaveLength(0));
  });

  it('choosing the current status sends nothing', async () => {
    await open();
    await chooseStatus('Planned', 'Breakfast');
    expect(updateMock).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Planned: Breakfast')).toBeNull();
  });

  it('says when an unclear status change did happen', async () => {
    updateMock.mockImplementation(async () => {
      onServer('breakfast', { status: 'COMPLETED' });
      throw net();
    });
    await open();
    await chooseStatus('Completed', 'Breakfast');
    expect(await screen.findByText('The activity now shows that status')).toBeTruthy();
    expect(screen.queryByText(STATUS_UNCERTAIN_MESSAGE)).toBeNull();
  });

  it('a status change of a deleted activity says it was deleted', async () => {
    updateMock.mockImplementation(async () => {
      server = server.filter((a) => a.id !== 'breakfast');
      throw missing();
    });
    await open();
    await chooseStatus('Completed', 'Breakfast');
    expect((await screen.findAllByText(ALREADY_DELETED_MESSAGE)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Trip not found')).toBeNull();
  });

  it('keeps the activity when a delete is refused', async () => {
    deleteMock.mockRejectedValue(http(403));
    await open();
    await menuAction('Delete', 'Breakfast');
    await press('Delete activity');
    expect((await screen.findAllByText('You do not have access to that.')).length).toBeGreaterThan(
      0,
    );
    expect(actions('Breakfast')).toBeTruthy();
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('never takes a read cancelled by another write for a successful one', async () => {
    deleteMock.mockRejectedValue(net());
    updateMock.mockImplementation(async () => onServer('dinner', { status: 'COMPLETED' }));
    await open();
    const slow = deferred<ActivityDto[]>();
    listMock.mockReturnValueOnce(slow.promise);
    await menuAction('Delete', 'Breakfast');
    await press('Delete activity');
    // While the read after the delete is still out, another write succeeds.
    await chooseStatus('Completed', 'Fado dinner');
    await act(async () => slow.reject(net()));
    expect((await screen.findAllByText(STATUS_NOT_RELOADED_MESSAGE)).length).toBeGreaterThan(0);
    expect(screen.queryByText(DELETE_UNCERTAIN_MESSAGE)).toBeNull();
  });

  it.each([
    ['a conflict', changed(), STATUS_CONFLICT_MESSAGE],
    ['an unclear result', net(), STATUS_UNCERTAIN_MESSAGE],
  ])('explains %s, reloads and does not resend', async (_name, error, message) => {
    updateMock.mockRejectedValue(error);
    await open();
    const reads = listMock.mock.calls.length;
    await chooseStatus('Completed', 'Breakfast');
    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
    expect(listMock.mock.calls.length).toBeGreaterThan(reads);
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  const confirmDelete = async () => {
    await menuAction('Delete', 'Breakfast');
    await press('Delete activity');
  };

  it('deletes only after confirmation, and removes only after the server answers', async () => {
    let answer: () => void = () => {};
    deleteMock.mockReturnValue(new Promise<void>((resolve) => (answer = resolve)));
    await open();
    await menuAction('Delete', 'Breakfast');
    await press('Keep activity');
    expect(deleteMock).not.toHaveBeenCalled();
    await confirmDelete();
    expect(screen.getByText('Breakfast')).toBeTruthy();
    server = server.filter((a) => a.id !== 'breakfast');
    await act(async () => answer());
    await waitFor(() => expect(queryActions('Breakfast')).toBeNull());
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('treats an already deleted activity as gone, not as a lost trip', async () => {
    deleteMock.mockImplementation(async () => {
      server = server.filter((a) => a.id !== 'breakfast');
      throw missing();
    });
    await open();
    await confirmDelete();
    expect(await screen.findByText('This activity had already been deleted.')).toBeTruthy();
    expect(queryActions('Breakfast')).toBeNull();
    expect(screen.queryByText('Trip not found')).toBeNull();
  });

  it('after an unclear delete trusts only the read', async () => {
    deleteMock.mockRejectedValue(net());
    await open();
    await confirmDelete();
    expect((await screen.findAllByText(DELETE_UNCERTAIN_MESSAGE)).length).toBeGreaterThan(0);
    expect(actions('Breakfast')).toBeTruthy();

    server = server.filter((a) => a.id !== 'breakfast');
    await confirmDelete();
    expect(await screen.findByText('The activity is no longer in the itinerary')).toBeTruthy();
    await waitFor(() => expect(queryActions('Breakfast')).toBeNull());
    expect(deleteMock).toHaveBeenCalledTimes(2);
  });
});

describe('access and accounts', () => {
  it('a trip 404 on read ends on Trip not found and forgets the itinerary', async () => {
    await open();
    tripGone = true;
    await press('Reload itinerary');
    expect(await screen.findByText('Trip not found')).toBeTruthy();
    expect(screen.queryByText('Old town walk')).toBeNull();
    await waitFor(() => expect(cached()).toBeUndefined());
  });

  it('a trip 404 on a write is lost access too', async () => {
    updateMock.mockImplementation(async () => {
      tripGone = true;
      throw http(404);
    });
    await open();
    await chooseStatus('Completed', 'Breakfast');
    expect(await screen.findByText('Trip not found')).toBeTruthy();
    await waitFor(() => expect(cached()).toBeUndefined());
  });

  it('a dialog that loses access keeps the text, turns Save off and forgets the data', async () => {
    updateMock.mockImplementation(async () => {
      tripGone = true;
      throw http(404);
    });
    await openEdit('Fado dinner');
    await type('Title', 'My title');
    await press('Save changes');
    expect(await screen.findByRole('button', { name: 'Back to My Trips' })).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('My title');
    expect(button('Save changes').props.accessibilityState.disabled).toBe(true);
    await waitFor(() => expect(cached()).toBeUndefined());
  });

  it('shows a member the same controls as the owner', async () => {
    getTripMock.mockResolvedValue({ ...trip, ownerId: 'user-9', role: 'MEMBER' });
    await open();
    expect(button('Add activity to this day')).toBeTruthy();
    await press('Actions for Breakfast');
    expect(screen.getByLabelText('Edit Breakfast')).toBeTruthy();
    expect(screen.getByLabelText('Delete Breakfast')).toBeTruthy();
  });

  it("a late answer never recreates the previous account's entry", async () => {
    let answer: (value: ActivityDto) => void = () => {};
    updateMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await open();
    await chooseStatus('Completed', 'Breakfast');

    server = [activity('theirs', 'Their plan')];
    await switchUser('user-2');
    // What `CacheIsolation` does in the app on an account change.
    client.removeQueries({ queryKey: ['itinerary', 'user-1'] });
    expect(await screen.findByText('Their plan')).toBeTruthy();
    await act(async () => answer({ ...breakfast, status: 'COMPLETED', version: 1 }));

    expect(cached('user-2')?.map((a) => a.id)).toEqual(['theirs']);
    // A late answer never recreates the previous account's entry.
    expect(cached('user-1')).toBeUndefined();
    expect(screen.queryByText('Breakfast')).toBeNull();
    expect(listMock).toHaveBeenLastCalledWith('t1', expect.anything(), 'user-2');
  });

  it('does not read for the previous account after an unclear write ends late', async () => {
    const answer = deferred<ActivityDto>();
    updateMock.mockReturnValue(answer.promise);
    await open();
    await chooseStatus('Completed', 'Breakfast');
    server = [activity('theirs', 'Their plan')];
    await switchUser('user-2');
    expect(await screen.findByText('Their plan')).toBeTruthy();
    // What `CacheIsolation` does in the app on an account change.
    client.removeQueries({ queryKey: ['itinerary', 'user-1'] });
    client.getMutationCache().clear();
    const reads = listMock.mock.calls.length;
    await act(async () => answer.reject(net()));
    expect(listMock).toHaveBeenCalledTimes(reads);
    expect(cached('user-1')).toBeUndefined();
    expect(screen.queryByText(STATUS_UNCERTAIN_MESSAGE)).toBeNull();
    expect(screen.queryByText(STATUS_NOT_RELOADED_MESSAGE)).toBeNull();
  });

  it('asks nothing for the section that is hidden', async () => {
    await open();
    await openSection('Members');
    await waitFor(() => expect(membersMock).toHaveBeenCalled());
    const reads = listMock.mock.calls.length;
    await act(async () => {
      await client.invalidateQueries({ queryKey: itineraryKeys.trip('user-1', 't1') });
    });
    expect(listMock).toHaveBeenCalledTimes(reads);
  });

  it.each([
    [
      'succeeds',
      (answer: ReturnType<typeof deferred<ActivityDto>>) =>
        answer.resolve({ ...dinner, title: 'Private plan', version: 1 }),
    ],
    [
      'is left uncertain',
      (answer: ReturnType<typeof deferred<ActivityDto>>) => answer.reject(net()),
    ],
  ])('an account switch while Save is running is unaffected when it %s', async (_name, end) => {
    const answer = deferred<ActivityDto>();
    updateMock.mockReturnValue(answer.promise);
    await openEdit('Fado dinner');
    await type('Title', 'Private plan');
    await press('Save changes');
    expect(updateMock).toHaveBeenCalledTimes(1);

    // The same activity as the other account sees it.
    server = [{ ...dinner, title: 'Their dinner' }];
    await switchUser('user-2');
    // What `CacheIsolation` does in the app on an account change.
    client.removeQueries({ queryKey: ['itinerary', 'user-1'] });
    client.getMutationCache().clear();
    await waitFor(() => expect(screen.getByLabelText('Title').props.value).toBe('Their dinner'));
    // The new account's dialog is its own: not saving, nothing typed.
    expect(button('Save changes').props.accessibilityState).toMatchObject({
      disabled: true,
      busy: false,
    });
    const reads = listMock.mock.calls.length;

    await act(async () => end(answer));
    expect(screen).toHavePathname('/trips/t1/activities/dinner');
    expect(screen.getByLabelText('Title').props.value).toBe('Their dinner');
    expect(screen.queryByText('Activity updated')).toBeNull();
    expect(screen.queryByText(SAVE_UNCERTAIN_MESSAGE)).toBeNull();
    expect(screen.queryByText('Private plan')).toBeNull();
    expect(cached('user-1')).toBeUndefined();
    expect(cached('user-2')?.map((a) => a.title)).toEqual(['Their dinner']);
    expect(listMock).toHaveBeenCalledTimes(reads);
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('does not carry typed input to another account', async () => {
    await openNew();
    await type('Title', 'Private plan');
    await switchUser('user-2');
    await waitFor(() => expect(screen.getByLabelText('Title').props.value).toBe(''));
  });
});

describe('cache cleanup', () => {
  it('dropping a trip from the list forgets its unread itinerary only', () => {
    client.setQueryData(itineraryKeys.trip('user-1', 't1'), [walk]);
    client.setQueryData(itineraryKeys.trip('user-1', 't2'), [walk]);
    client.setQueryData(itineraryKeys.trip('user-2', 't1'), [walk]);
    dropFromList(client, 'user-1', 't1');
    expect(cached()).toBeUndefined();
    expect(client.getQueryData(itineraryKeys.trip('user-1', 't2'))).toHaveLength(1);
    expect(cached('user-2')).toHaveLength(1);
  });

  it('does not remove an itinerary a screen is still reading', async () => {
    await open();
    dropItinerary(client, 'user-1', 't1');
    expect(cached()).toHaveLength(5);
  });

  /** Reads the itinerary, then goes back to Overview, where a trip is deleted or left. */
  const visitThenOverview = async () => {
    await open();
    expect(cached()).toHaveLength(5);
    await openSection('Overview');
  };

  it('forgets the itinerary of a deleted trip', async () => {
    (deleteTrip as jest.Mock).mockResolvedValue(undefined);
    await visitThenOverview();
    await chooseAction('Delete trip');
    await fireEvent.press(screen.getAllByRole('button', { name: 'Delete trip' }).at(-1)!);
    await waitFor(() => expect(deleteTrip).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(cached()).toBeUndefined());
  });

  it('forgets the itinerary of a trip the member left', async () => {
    getTripMock.mockResolvedValue({ ...trip, ownerId: 'user-9', role: 'MEMBER' });
    (leaveTrip as jest.Mock).mockResolvedValue(undefined);
    await visitThenOverview();
    await chooseAction('Leave trip');
    await fireEvent.press(screen.getAllByRole('button', { name: 'Leave trip' }).at(-1)!);
    await waitFor(() => expect(leaveTrip).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(cached()).toBeUndefined());
  });

  it('forgets an earlier membership when an invitation is accepted', () => {
    client.setQueryData(itineraryKeys.trip('user-1', 't1'), [walk]);
    client.setQueryData(itineraryKeys.trip('user-2', 't1'), [walk]);
    afterAccepted(client, 'user-1', 'inv-1', 't1');
    expect(cached()).toBeUndefined();
    expect(cached('user-2')).toHaveLength(1);
  });
});

describe('manual order and scheduling', () => {
  const museum = activity('museum', 'Museum', { position: 2 });
  // A cancelled (or completed) activity keeps its place: it is not moved, and others move around it.
  const park = activity('park', 'Park', { position: 3, status: 'CANCELLED' });
  const other = activity('idea2', 'Cooking class', { date: null, position: 4 });
  const DAY = '2099-03-12';

  beforeEach(() => {
    server = [walk, museum, park, breakfast, dinner, idea, other, stray];
    reorderMock.mockImplementation(async (_t, input: { activityIds: string[] }) => {
      server = server.map((a) => {
        const position = input.activityIds.indexOf(a.id);
        return position < 0 ? a : { ...a, position };
      });
    });
    updateMock.mockImplementation(async (_t, id, { version: _v, ...changes }) =>
      onServer(id, changes),
    );
  });

  const untimed = () => titlesIn('Activities without a time');
  /** Opens the card's menu and picks the option spoken as `name`. */
  const choose = async (title: string, name: string) => {
    // Ordering is the drag handle's (a screen reader's "move up" / "move down"), no longer the menu's.
    const order = /^Move (.+) (up|down)$/.exec(name);
    // (A day outside the trip's dates has no handles: its cards keep Move up / Move down in the menu.)
    if (order && screen.queryByLabelText(`Reorder ${title}`)) {
      await fireEvent(screen.getByLabelText(`Reorder ${title}`), 'accessibilityAction', {
        nativeEvent: { actionName: order[2] === 'up' ? 'decrement' : 'increment' },
      });
      return;
    }
    await press(`Actions for ${title}`);
    await fireEvent.press(screen.getByLabelText(name));
    await menuGone();
  };
  /** The names of the options of a card's menu. */
  const menuOf = async (title: string) => {
    await press(`Actions for ${title}`);
    const names = within(screen.getByTestId('menu-modal'))
      .getAllByRole('menuitem' as never)
      .map((node) => node.props.accessibilityLabel);
    await press(`Actions for ${title}`);
    return names;
  };
  const pickDay = (day: string) =>
    fireEvent.press(screen.getByRole('button', { name: new RegExp(`${day} March 2099`) }));

  it('offers ordering only where an activity can go, and never for a timed one', async () => {
    await open();
    expect(await menuOf('Old town walk')).toEqual([
      'Edit Old town walk',
      'Move Old town walk to another day',
      'Unschedule Old town walk',
      'Delete Old town walk',
    ]);
    // Ordering is the drag handle's (pointer, keyboard, screen reader), not the menu's: planned, untimed ones only.
    for (const title of ['Old town walk', 'Museum', 'Surf lesson']) {
      expect((await menuOf(title)).filter((n) => / (up|down)$/.test(n))).toEqual([]);
    }
    expect(screen.getByLabelText('Reorder Museum')).toBeTruthy();
    expect((await menuOf('Park')).filter((n) => / (up|down)$/.test(n))).toEqual([]);
    expect((await menuOf('Breakfast')).filter((n) => / (up|down)$/.test(n))).toEqual([]);
    expect(await menuOf('Surf lesson')).toEqual([
      'Edit Surf lesson',
      'Schedule Surf lesson',
      'Delete Surf lesson',
    ]);
    // Alone in its (outside) day: nowhere to go.
    expect((await menuOf('Day trip to Sintra')).filter((n) => / (up|down)$/.test(n))).toEqual([]);
  });

  it('sends the whole group in its new order and moves only once the server agrees', async () => {
    const answer = deferred<void>();
    const apply = reorderMock.getMockImplementation()!;
    reorderMock.mockImplementation(async (...args) => {
      await answer.promise;
      return apply(...args);
    });
    await open();
    await choose('Museum', 'Move Museum up');
    expect(reorderMock).toHaveBeenCalledWith(
      't1',
      {
        date: DAY,
        activityIds: ['museum', 'walk', 'park'],
        expectedActivityIds: ['walk', 'museum', 'park'],
      },
      'user-1',
    );
    // The handle drops the card where it was put at once; the server is asked, and agrees or puts it back.
    expect(untimed()).toEqual(['Museum', 'Old town walk', 'Park']);
    // The read that follows never answers: what moves the cards is the accepted order itself.
    const read = listMock.getMockImplementation()!;
    listMock.mockImplementation(() => new Promise(() => {}));
    const reads = listMock.mock.calls.length;
    await act(async () => answer.resolve());
    await waitFor(() => expect(untimed()).toEqual(['Museum', 'Old town walk', 'Park']));
    expect(listMock.mock.calls.length).toBeGreaterThan(reads);
    expect(titlesIn('Timed activities')).toEqual(['Breakfast', 'Fado dinner']);
    expect(await screen.findByText('Order updated')).toBeTruthy();
    listMock.mockImplementation(read);
  });

  it('orders the unscheduled ones with a null date', async () => {
    await open();
    await choose('Surf lesson', 'Move Surf lesson down');
    expect(reorderMock.mock.calls[0][1]).toEqual({
      date: null,
      activityIds: ['idea2', 'idea'],
      expectedActivityIds: ['idea', 'idea2'],
    });
    await waitFor(() =>
      expect(titlesIn('Unscheduled activities')).toEqual(['Cooking class', 'Surf lesson']),
    );
  });

  it('keeps a day outside the trip dates to itself', async () => {
    server = [
      stray,
      activity('stray2', 'Second', { date: '2099-04-02', position: 1 }),
      activity('later', 'Later', { date: '2099-04-03' }),
    ];
    await open();
    // No handles here, so the menu keeps its Move up / Move down.
    expect(screen.queryByLabelText('Reorder Second')).toBeNull();
    expect(await menuOf('Second')).toContain('Move Second up');
    await choose('Second', 'Move Second up');
    expect(reorderMock.mock.calls[0][1]).toEqual({
      date: '2099-04-02',
      activityIds: ['stray2', 'stray'],
      expectedActivityIds: ['stray', 'stray2'],
    });
    expect(await menuOf('Later')).not.toContain('Move Later up');
  });

  it('one order at a time: marks the moved card and blocks other scheduling', async () => {
    const answer = deferred<void>();
    reorderMock.mockReturnValue(answer.promise);
    await open();
    // Two "move up" in one go (a screen reader's action twice): one order is sent.
    await act(async () => {
      const nudge = () =>
        fireEvent(screen.getByLabelText('Reorder Museum'), 'accessibilityAction', {
          nativeEvent: { actionName: 'decrement' },
        });
      nudge();
      nudge();
    });
    expect(reorderMock).toHaveBeenCalledTimes(1);
    expect(await screen.findByLabelText('Saving Museum')).toBeTruthy();
    expect(await menuOf('Surf lesson')).toEqual(['Edit Surf lesson', 'Delete Surf lesson']);
    // Anything else about another activity still works.
    await chooseStatus('Completed', 'Breakfast');
    expect(updateMock).toHaveBeenCalledTimes(1);
    await act(async () => answer.resolve());
    await waitFor(() => expect(screen.queryByLabelText('Saving Museum')).toBeNull());
    expect((await menuOf('Surf lesson')).filter((n) => / (up|down)$/.test(n))).toEqual([]);
  });

  it('on itinerary_changed reloads, explains and does not send again', async () => {
    reorderMock.mockImplementation(async () => {
      server = [...server, activity('new', 'Added by Bo', { position: 9 })];
      throw http(409, 'itinerary_changed');
    });
    await open();
    await choose('Museum', 'Move Museum up');
    expect((await screen.findAllByText(ORDER_CONFLICT_MESSAGE)).length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(untimed()).toEqual(['Old town walk', 'Museum', 'Park', 'Added by Bo']),
    );
    expect(reorderMock).toHaveBeenCalledTimes(1);
  });

  it('after an unclear result believes only what it reads', async () => {
    reorderMock.mockRejectedValue(net());
    await open();
    await choose('Museum', 'Move Museum up');
    expect((await screen.findAllByText(ORDER_UNCERTAIN_MESSAGE)).length).toBeGreaterThan(0);
    expect(untimed()).toEqual(['Old town walk', 'Museum', 'Park']);
    expect(reorderMock).toHaveBeenCalledTimes(1);

    const apply = async () => {
      server = server.map((a) => (a.id === 'museum' ? { ...a, position: 0 } : a));
      server = server.map((a) => (a.id === 'walk' ? { ...a, position: 2 } : a));
      throw net();
    };
    reorderMock.mockImplementation(apply);
    await choose('Museum', 'Move Museum up');
    expect(await screen.findByText('The activities are now in that order')).toBeTruthy();
    await waitFor(() => expect(untimed()).toEqual(['Museum', 'Old town walk', 'Park']));
  });

  it('a lost membership during a reorder ends on Trip not found', async () => {
    reorderMock.mockImplementation(async () => {
      tripGone = true;
      throw http(404);
    });
    await open();
    await choose('Museum', 'Move Museum up');
    expect(await screen.findByText('Trip not found')).toBeTruthy();
    await waitFor(() => expect(cached()).toBeUndefined());
  });

  it('a reorder answered after an account switch writes and says nothing', async () => {
    const answer = deferred<void>();
    reorderMock.mockReturnValue(answer.promise);
    await open();
    await choose('Museum', 'Move Museum up');
    server = [activity('theirs', 'Their plan')];
    await switchUser('user-2');
    // What `CacheIsolation` does in the app on an account change.
    client.removeQueries({ queryKey: ['itinerary', 'user-1'] });
    client.getMutationCache().clear();
    await screen.findByText('Their plan');
    await act(async () => answer.resolve());
    await menuGone();
    expect(cached('user-1')).toBeUndefined();
    expect(cached('user-2')?.map((a) => a.id)).toEqual(['theirs']);
    expect(screen.queryByText('Order updated')).toBeNull();
  });

  it('moves a timed activity to another day, sending only the date so its times stay', async () => {
    await open();
    await choose('Fado dinner', 'Move Fado dinner to another day');
    await pickDay('14');
    expect(updateMock).toHaveBeenCalledWith(
      't1',
      'dinner',
      { date: '2099-03-14', version: 0 },
      'user-1',
    );
    expect(await screen.findByText('Moved to Sat 14 Mar 2099')).toBeTruthy();
    expect(screen.queryByText('Move to day')).toBeNull();
  });

  it('does not offer days outside the trip, and closing or the same day sends nothing', async () => {
    await open();
    await choose('Old town walk', 'Move Old town walk to another day');
    expect(
      screen.getByRole('button', { name: /11 March 2099, not available/ }).props.accessibilityState
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole('button', { name: /19 March 2099, not available/ }).props.accessibilityState
        .disabled,
    ).toBe(true);
    await pickDay('12');
    expect(screen.queryByText('Move to day')).toBeNull();
    await choose('Old town walk', 'Move Old town walk to another day');
    await press('Close calendar');
    expect(screen.queryByText('Move to day')).toBeNull();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('schedules an unscheduled activity with a day and nothing else', async () => {
    await open();
    await choose('Surf lesson', 'Schedule Surf lesson');
    expect(screen.getByText('Schedule on')).toBeTruthy();
    await pickDay('13');
    expect(updateMock.mock.calls[0].slice(1, 3)).toEqual([
      'idea',
      { date: '2099-03-13', version: 0 },
    ]);
  });

  it('brings an activity outside the dates back into the trip', async () => {
    await open();
    await choose('Day trip to Sintra', 'Move Day trip to Sintra to another day');
    await pickDay('15');
    expect(updateMock.mock.calls[0][2]).toEqual({ date: '2099-03-15', version: 0 });
    await waitFor(() => expect(screen.queryByText('Outside trip dates')).toBeNull());
  });

  it('unschedules an untimed activity at once, changing only its date', async () => {
    await open();
    await choose('Old town walk', 'Unschedule Old town walk');
    expect(screen.queryByText('Remove the times?')).toBeNull();
    expect(updateMock.mock.calls[0][2]).toEqual({ date: null, version: 0 });
    await waitFor(() => expect(titlesIn('Unscheduled activities')).toContain('Old town walk'));
  });

  it('asks before unscheduling a timed activity, then clears the times with it', async () => {
    await open();
    await choose('Fado dinner', 'Unschedule Fado dinner');
    expect(screen.getByText('Remove the times?')).toBeTruthy();
    await press('Keep as it is');
    expect(updateMock).not.toHaveBeenCalled();
    await choose('Fado dinner', 'Unschedule Fado dinner');
    await press('Unschedule');
    expect(updateMock.mock.calls[0][2]).toEqual({
      date: null,
      startTime: null,
      endTime: null,
      version: 0,
    });
  });

  it('refuses to overwrite a change made while the question was open', async () => {
    updateMock.mockRejectedValue(changed());
    await open();
    await choose('Fado dinner', 'Unschedule Fado dinner');
    onServer('dinner', { title: 'Their dinner' });
    await act(async () => {
      await client.refetchQueries({ queryKey: itineraryKeys.trip('user-1', 't1') });
    });
    await press('Unschedule');
    // The version it had when asked, not the newer one.
    expect(updateMock.mock.calls[0][2].version).toBe(0);
    expect((await screen.findAllByText(MOVE_CONFLICT_MESSAGE)).length).toBeGreaterThan(0);
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('offers no order in a group while one of it is saving', async () => {
    const answer = deferred<ActivityDto>();
    updateMock.mockReturnValue(answer.promise);
    await open();
    await chooseStatus('Completed', 'Park');
    await screen.findByLabelText('Saving Park');
    const names = await menuOf('Museum');
    expect(names.filter((n) => / (up|down)$/.test(n))).toEqual([]);
    expect(names).toContain('Move Museum to another day');
    await act(async () => answer.resolve(onServer('park', { status: 'COMPLETED' })));
    await waitFor(() => expect(screen.queryByLabelText('Saving Park')).toBeNull());
    // Ordering is the handle's, not the menu's.
    expect((await menuOf('Museum')).filter((n) => / (up|down)$/.test(n))).toEqual([]);
  });

  it('moves among the planned ones and leaves the cancelled one where it is, from the handle', async () => {
    await open();
    // The cancelled Park keeps the last place, so the Museum cannot go down past it: nothing is sent.
    await fireEvent(screen.getByLabelText('Reorder Museum'), 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    expect(reorderMock).not.toHaveBeenCalled();
    await choose('Museum', 'Move Museum up');
    expect(reorderMock).toHaveBeenCalledTimes(1);
    expect(reorderMock.mock.calls[0][1]).toEqual({
      date: DAY,
      activityIds: ['museum', 'walk', 'park'],
      expectedActivityIds: ['walk', 'museum', 'park'],
    });
  });

  it('says so when a stale order cannot even be read back', async () => {
    reorderMock.mockImplementation(async () => {
      listMock.mockRejectedValue(net());
      throw http(409, 'itinerary_changed');
    });
    await open();
    await choose('Museum', 'Move Museum up');
    expect((await screen.findAllByText(STATUS_NOT_RELOADED_MESSAGE)).length).toBeGreaterThan(0);
    expect(screen.queryByText(ORDER_CONFLICT_MESSAGE)).toBeNull();
    expect(reorderMock).toHaveBeenCalledTimes(1);
  });

  it('says a move happened when an unclear answer is followed by a read that shows it', async () => {
    updateMock.mockImplementation(async () => {
      onServer('walk', { date: null });
      throw net();
    });
    await open();
    await choose('Old town walk', 'Unschedule Old town walk');
    expect(await screen.findByText('The activity is now there')).toBeTruthy();
    expect(screen.queryByText(MOVE_UNCERTAIN_MESSAGE)).toBeNull();
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('does not claim a move the read does not show', async () => {
    updateMock.mockRejectedValue(net());
    await open();
    await choose('Old town walk', 'Unschedule Old town walk');
    expect((await screen.findAllByText(MOVE_UNCERTAIN_MESSAGE)).length).toBeGreaterThan(0);
    expect(untimed()).toContain('Old town walk');
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('shows why a day was refused and reads the trip dates again', async () => {
    updateMock.mockRejectedValue(
      new ApiError('http', 400, 'x', {
        fieldErrors: [{ field: 'date', message: 'must be within the trip dates' }],
      }),
    );
    await open();
    const reads = getTripMock.mock.calls.length;
    await choose('Old town walk', 'Move Old town walk to another day');
    await pickDay('14');
    expect(
      (await screen.findAllByText('Date must be within the trip dates.')).length,
    ).toBeGreaterThan(0);
    await waitFor(() => expect(getTripMock.mock.calls.length).toBeGreaterThan(reads));
  });

  it('says so when the activity being moved was deleted', async () => {
    updateMock.mockImplementation(async () => {
      server = server.filter((a) => a.id !== 'walk');
      throw missing();
    });
    await open();
    await choose('Old town walk', 'Unschedule Old town walk');
    expect((await screen.findAllByText(ALREADY_DELETED_MESSAGE)).length).toBeGreaterThan(0);
  });

  it('closes an open day picker when an order is started, so nothing is rescheduled', async () => {
    const answer = deferred<void>();
    reorderMock.mockReturnValue(answer.promise);
    await open();
    await choose('Old town walk', 'Move Old town walk to another day');
    expect(screen.getByText('Move to day')).toBeTruthy();
    await choose('Museum', 'Move Museum up');
    await waitFor(() => expect(screen.queryByText('Move to day')).toBeNull());
    expect(updateMock).not.toHaveBeenCalled();
    await act(async () => answer.resolve());
  });

  it('does not bring a day picker back after another day was looked at', async () => {
    await open();
    await choose('Old town walk', 'Move Old town walk to another day');
    await fireEvent.press(screen.getByRole('tab', { name: /13 March/ }));
    await fireEvent.press(screen.getByRole('tab', { name: /12 March/ }));
    expect(screen.getByRole('button', { name: 'Actions for Old town walk' })).toBeTruthy();
    expect(screen.queryByText('Move to day')).toBeNull();
  });

  it('closes the day picker when the activity changes under it', async () => {
    await open();
    await choose('Old town walk', 'Move Old town walk to another day');
    onServer('walk', { date: '2099-03-13' });
    await act(async () => {
      await client.refetchQueries({ queryKey: itineraryKeys.trip('user-1', 't1') });
    });
    expect(await screen.findByText(CHANGED_WHILE_CHOOSING_MESSAGE)).toBeTruthy();
    expect(screen.queryByText('Move to day')).toBeNull();
    expect(updateMock).not.toHaveBeenCalled();
  });
});

describe('place search in the activity form', () => {
  const searchMock = searchPlaces as jest.Mock;
  const towerPlace: NonNullable<ActivityDto['place']> = {
    latitude: 38.691586,
    longitude: -9.215929,
    source: 'GEOAPIFY' as const,
    placeId: 'tower',
    attribution: '© OpenStreetMap contributors (Open Database License)',
  };
  const marketPlace = { ...towerPlace, latitude: 38.7067, placeId: 'market', attribution: null };
  const suggestion = (name: string, place = towerPlace) => ({
    name,
    address: `${name}, Lisbon`,
    category: null,
    resultType: 'amenity',
    city: 'Lisbon',
    country: 'Portugal',
    place,
  });
  const pinnedDinner = (over: Partial<ActivityDto> = {}) =>
    onServer('dinner', {
      locationName: 'Tower',
      address: 'Tower, Lisbon',
      place: towerPlace,
      ...over,
    });

  beforeEach(() => {
    searchMock.mockReset();
    searchMock.mockResolvedValue({
      items: [suggestion('Market', marketPlace)],
      attribution: [{ text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' }],
    });
    updateMock.mockImplementation(async (_t, _a, input) => {
      const { version: _version, ...changes } = input;
      return onServer('dinner', changes);
    });
    createMock.mockImplementation(async (_t, input) => activity('new', input.title, input));
  });

  const flush = async () => {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
  };
  const pick = async (text: string, name: string) => {
    await type('Search for a place', text);
    await flush();
    await press(new RegExp(`^${name},`));
  };
  const value = (label: string) => screen.getByLabelText(label).props.value;
  const name = () => value('Location name (optional)');
  const address = () => value('Address (optional)');
  const pinned = () => screen.queryByText('Map location selected') !== null;
  const done = () => waitFor(() => expect(screen).toHavePathname('/trips/t1'));
  const patch = (call = 0) => updateMock.mock.calls[call][2];

  it('fills name, address and pin from a choice and creates with all three', async () => {
    await openNew();
    await type('Title', 'Lunch');
    await pick('Market', 'Market');
    expect([name(), address(), pinned()]).toEqual(['Market', 'Market, Lisbon', true]);
    expect(value('Title')).toBe('Lunch');
    await press('Add activity');
    await waitFor(() => expect(createMock).toHaveBeenCalled());
    expect(createMock.mock.calls[0][1]).toStrictEqual({
      title: 'Lunch',
      category: 'OTHER',
      date: '2099-03-12',
      locationName: 'Market',
      address: 'Market, Lisbon',
      place: marketPlace,
    });
    await done();
  });

  it('is laid out as what, where, when and the rest', async () => {
    await openNew();
    const dialog = within(screen.getByTestId('modal-dialog', { includeHiddenElements: true }));
    const wanted =
      /^(Activity details|Title|Category|Location|Search for a place|Location name \(optional\)|Address \(optional\)|Schedule|When|Date|Start time \(optional\)|End time \(optional\)|Additional details|Description \(optional\))$/;
    // The visible texts, in the order they are on screen.
    const shown = dialog.getAllByText(wanted).map((node) => node.props.children);
    expect(shown).toEqual([
      'Activity details',
      'Title',
      'Category',
      'Location',
      'Search for a place',
      'Location name (optional)',
      'Address (optional)',
      'Schedule',
      'When',
      'Date',
      'Start time (optional)',
      'End time (optional)',
      'Additional details',
      'Description (optional)',
    ]);
    expect(screen.getByLabelText('Search for a place').props.placeholder).toBe(
      'Search landmarks, restaurants, hotels...',
    );
  });

  it.each<[string, [string, string][], string]>([
    [
      'the location before the schedule',
      [
        ['Date', 'soon'],
        ['Location name (optional)', 'x'.repeat(201)],
      ],
      'Location name (optional)',
    ],
    [
      'the schedule before the description',
      [
        ['Description (optional)', 'x'.repeat(2001)],
        ['Start time (optional)', '99:99'],
      ],
      'Start time (optional)',
    ],
  ])('focuses the first invalid field on screen: %s', async (_, typed, first) => {
    await openNew();
    await type('Title', 'Lunch');
    for (const [label, value] of typed) await type(label, value);
    const focus = jest.spyOn(TextInput.prototype as unknown as { focus: () => void }, 'focus');
    focus.mockClear();
    try {
      await press('Add activity');
      expect(
        focus.mock.contexts.map(
          (node) =>
            (node as unknown as { props: { accessibilityLabel: string } }).props.accessibilityLabel,
        ),
      ).toEqual([first]);
      expect(createMock).not.toHaveBeenCalled();
    } finally {
      focus.mockRestore();
    }
  });

  it('creates a manual activity while search is unavailable', async () => {
    searchMock.mockRejectedValue(
      new ApiError('http', 503, 'x', { code: 'place_search_unavailable' }),
    );
    await openNew();
    await type('Title', 'Lunch');
    await type('Search for a place', 'Market');
    await flush();
    expect(screen.getByText(/Place search is unavailable/)).toBeTruthy();
    await type('Location name (optional)', 'Typed by hand');
    await press('Add activity');
    await waitFor(() => expect(createMock).toHaveBeenCalled());
    expect(createMock.mock.calls[0][1]).not.toHaveProperty('place');
    expect(createMock.mock.calls[0][1].locationName).toBe('Typed by hand');
  });

  it('shows a saved pin with its credits and asks nothing', async () => {
    pinnedDinner();
    await openEdit('Fado dinner');
    expect(pinned()).toBe(true);
    const dialog = within(screen.getByTestId('modal-dialog', { includeHiddenElements: true }));
    expect(dialog.getByRole('link', { name: towerPlace.attribution! })).toBeTruthy();
    expect(dialog.getByRole('link', { name: 'Powered by Geoapify' })).toBeTruthy();
    await flush();
    expect(searchMock).not.toHaveBeenCalled();
    expect(button('Save changes').props.accessibilityState.disabled).toBe(true);
  });

  it('removes a pin with an explicit null and keeps the text', async () => {
    pinnedDinner();
    await openEdit('Fado dinner');
    await press('Remove map location');
    expect([name(), address(), pinned()]).toEqual(['Tower', 'Tower, Lisbon', false]);
    await press('Save changes');
    await done();
    expect(patch()).toStrictEqual({ place: null, version: 1 });
  });

  it('replaces a pin with a whole new one', async () => {
    pinnedDinner();
    await openEdit('Fado dinner');
    await pick('Market', 'Market');
    await press('Save changes');
    await done();
    expect(patch()).toStrictEqual({
      locationName: 'Market',
      address: 'Market, Lisbon',
      place: marketPlace,
      version: 1,
    });
  });

  it('keeps the pin through a rename, sending only the name', async () => {
    pinnedDinner();
    await openEdit('Fado dinner');
    await type('Location name (optional)', 'Meet at the tower');
    expect(pinned()).toBe(true);
    await press('Save changes');
    await done();
    expect(patch()).toStrictEqual({ locationName: 'Meet at the tower', version: 1 });
  });

  it('says the pin goes with a changed address, and restores it when the address returns', async () => {
    pinnedDinner();
    await openEdit('Fado dinner');
    await type('Address (optional)', '  Tower,\u00a0Lisbon ');
    expect(pinned()).toBe(true);
    await type('Address (optional)', 'Rua Augusta');
    expect(pinned()).toBe(false);
    expect(screen.getByText(/the map location will be removed/)).toBeTruthy();
    await type('Address (optional)', 'Tower, Lisbon');
    expect(pinned()).toBe(true);
    expect(button('Save changes').props.accessibilityState.disabled).toBe(true);
    await type('Address (optional)', 'Rua Augusta');
    await press('Save changes');
    await done();
    expect(patch()).toStrictEqual({ address: 'Rua Augusta', place: null, version: 1 });
  });

  it('sends the pin again when the same place is chosen under a new address', async () => {
    pinnedDinner({ address: 'Old wording' });
    searchMock.mockResolvedValue({ items: [suggestion('Tower')], attribution: [] });
    await openEdit('Fado dinner');
    await pick('Tower', 'Tower');
    await press('Save changes');
    await done();
    expect(patch()).toStrictEqual({ address: 'Tower, Lisbon', place: towerPlace, version: 1 });
  });

  it('keeps the chosen place and typed text when a save is refused', async () => {
    updateMock.mockRejectedValue(new ApiError('http', 400, 'x', { detail: 'No.' }));
    await openEdit('Fado dinner');
    await pick('Market', 'Market');
    await press('Save changes');
    expect(await screen.findByText('No.')).toBeTruthy();
    expect([name(), address(), pinned()]).toEqual(['Market', 'Market, Lisbon', true]);
  });

  it('warns before discarding a chosen place', async () => {
    await openNew();
    await pick('Market', 'Market');
    await press('Cancel');
    expect(await screen.findByText('Discard this activity?')).toBeTruthy();
  });

  const conflictWith = (theirs: () => void) => {
    updateMock.mockImplementationOnce(async () => {
      theirs();
      throw changed();
    });
  };
  const rebased = async () => {
    await press('Save changes');
    expect(await screen.findByText(CONFLICT_MESSAGE)).toBeTruthy();
    await flush();
  };

  const asks = () => screen.queryByText('Another member changed the location too.') !== null;

  it('takes another member’s whole location when this form did not touch it', async () => {
    pinnedDinner();
    conflictWith(() =>
      onServer('dinner', { locationName: 'Theirs', address: 'Their street', place: marketPlace }),
    );
    await openEdit('Fado dinner');
    await type('Title', 'Mine');
    await rebased();
    expect(asks()).toBe(false);
    expect([name(), address(), pinned()]).toEqual(['Theirs', 'Their street', true]);
    expect(
      screen.getByText('Updated from the server: Location name, Address, Map location.'),
    ).toBeTruthy();
    await press('Save changes');
    await done();
    expect(patch(1)).toStrictEqual({ title: 'Mine', version: 2 });
  });

  it('keeps this form’s location through unrelated changes', async () => {
    conflictWith(() => onServer('dinner', { title: 'Theirs', status: 'COMPLETED' }));
    await openEdit('Fado dinner');
    await pick('Market', 'Market');
    await rebased();
    expect(asks()).toBe(false);
    await press('Save changes');
    await done();
    expect(patch(1)).toStrictEqual({
      locationName: 'Market',
      address: 'Market, Lisbon',
      place: marketPlace,
      version: 1,
    });
  });

  it.each([
    ['Keep my location', { address: 'My street', place: null }],
    ['Use their location', null],
  ])('an address edit against their new pin waits for a choice: %s', async (choice, sentAfter) => {
    pinnedDinner();
    conflictWith(() =>
      onServer('dinner', { locationName: 'Theirs', address: 'Their street', place: marketPlace }),
    );
    await openEdit('Fado dinner');
    await type('Address (optional)', 'My street');
    await rebased();
    expect(asks()).toBe(true);
    expect(screen.getByText('Their address: "Their street".')).toBeTruthy();
    expect(screen.getByText('Their map location: selected.')).toBeTruthy();
    expect([name(), address()]).toEqual(['Tower', 'My street']); // nothing mixed in
    await press('Save changes');
    expect(screen.getByText('Choose which location to keep before saving.')).toBeTruthy();
    expect(updateMock).toHaveBeenCalledTimes(1);

    await press(choice);
    expect(asks()).toBe(false);
    if (sentAfter) {
      await press('Save changes');
      await done();
      // The whole of this form's location, including the name over theirs.
      expect(patch(1)).toStrictEqual({ locationName: 'Tower', ...sentAfter, version: 2 });
    } else {
      expect([name(), address(), pinned()]).toEqual(['Theirs', 'Their street', true]);
      expect(button('Save changes').props.accessibilityState.disabled).toBe(true);
    }
  });

  it('does not silently delete a pin another member just added', async () => {
    conflictWith(() => onServer('dinner', { place: marketPlace }));
    await openEdit('Fado dinner');
    await type('Address (optional)', 'My street');
    await rebased();
    expect(asks()).toBe(true);
    expect(screen.getByText('Their map location: selected.')).toBeTruthy();
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('does not silently restore a pin removed here', async () => {
    pinnedDinner();
    conflictWith(() => onServer('dinner', { place: marketPlace }));
    await openEdit('Fado dinner');
    await press('Remove map location');
    await rebased();
    expect([pinned(), asks()]).toEqual([false, true]);
    await press('Keep my location');
    await press('Save changes');
    await done();
    expect(patch(1)).toStrictEqual({ place: null, version: 2 });
  });

  it('treats a newly chosen place as the answer to a pending choice', async () => {
    conflictWith(() => onServer('dinner', { address: 'Their street' }));
    await openEdit('Fado dinner');
    await type('Address (optional)', 'My street');
    await rebased();
    await pick('Market', 'Market');
    expect(asks()).toBe(false);
  });

  it('recognises an unanswered save by the location the server now has', async () => {
    updateMock.mockImplementation(async () => {
      onServer('dinner', {
        locationName: 'Market',
        address: 'Market, Lisbon',
        place: { ...marketPlace },
      });
      throw net();
    });
    await openEdit('Fado dinner');
    await pick('Market', 'Market');
    await press('Save changes');
    await done();
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('does not take an unanswered save for done when the pin is not there', async () => {
    updateMock.mockImplementation(async () => {
      onServer('dinner', { locationName: 'Market', address: 'Market, Lisbon' }); // ignored place
      throw net();
    });
    await openEdit('Fado dinner');
    await pick('Market', 'Market');
    await press('Save changes');
    expect(await screen.findByText(SAVE_UNCERTAIN_MESSAGE)).toBeTruthy();
  });

  it.each(['create', 'update'])(
    'says when a server from before locations ignored the pin (%s)',
    async (kind) => {
      createMock.mockImplementation(async (_t, input) =>
        activity('new', input.title, { ...input, place: null }),
      );
      updateMock.mockImplementation(async (_t, _a, input) =>
        onServer('dinner', { locationName: input.locationName, address: input.address }),
      );
      if (kind === 'create') {
        await openNew();
        await type('Title', 'Lunch');
      } else await openEdit('Fado dinner');
      await pick('Market', 'Market');
      await press(kind === 'create' ? 'Add activity' : 'Save changes');
      await done();
      expect(await screen.findByText('Saved without the map location')).toBeTruthy();
      expect(screen.queryByText(/^Activity (added|updated)$/)).toBeNull();
    },
  );

  it('recognises an unanswered pin removal only once the pin is gone', async () => {
    pinnedDinner();
    updateMock.mockImplementation(async () => {
      onServer('dinner', { title: 'Fado dinner' }); // the pin is still there
      throw net();
    });
    await openEdit('Fado dinner');
    await press('Remove map location');
    await press('Save changes');
    expect(await screen.findByText(SAVE_UNCERTAIN_MESSAGE)).toBeTruthy();

    updateMock.mockImplementation(async () => {
      onServer('dinner', { place: null });
      throw net();
    });
    await press('Save changes');
    await done();
  });

  it('has nothing to save after choosing the very place already saved', async () => {
    pinnedDinner();
    searchMock.mockResolvedValue({
      items: [{ ...suggestion('Tower', { ...towerPlace }), address: 'Tower, Lisbon' }],
      attribution: [],
    });
    await openEdit('Fado dinner');
    await pick('Tower', 'Tower');
    expect(button('Save changes').props.accessibilityState.disabled).toBe(true);
  });

  it('searches nothing while a save is running', async () => {
    updateMock.mockImplementation(() => new Promise(() => {}));
    await openEdit('Fado dinner');
    await type('Title', 'Mine');
    await press('Save changes');
    await type('Search for a place', 'Market');
    await flush();
    expect(searchMock).not.toHaveBeenCalled();
  });

  it('asks for a choice between two different pins, and stops once there is none to make', async () => {
    const third = { ...towerPlace, latitude: 40, placeId: 'third' };
    pinnedDinner();
    conflictWith(() => onServer('dinner', { place: third }));
    updateMock.mockImplementationOnce(async () => {
      // A second change while the choice is pending: theirs is now what this form has.
      onServer('dinner', { locationName: 'Market', address: 'Market, Lisbon', place: marketPlace });
      throw changed();
    });
    await openEdit('Fado dinner');
    await pick('Market', 'Market');
    // The first conflict replaced the pin this form had just chosen.
    await rebased();
    expect(asks()).toBe(true);
    expect(screen.getByText('Their address: "Tower, Lisbon".')).toBeTruthy();
    await press('Keep my location');
    await rebased();
    expect(asks()).toBe(false);
  });

  it('stops asking when the typed location is put back to what the server has', async () => {
    conflictWith(() => onServer('dinner', { locationName: 'Theirs' }));
    await openEdit('Fado dinner');
    await type('Address (optional)', 'My street');
    await rebased();
    expect(asks()).toBe(true);
    await type('Location name (optional)', 'Theirs');
    await type('Address (optional)', '');
    expect(asks()).toBe(false);
  });

  it('ignores an answer that arrives for an account that has left', async () => {
    let answer!: (error: unknown) => void;
    searchMock.mockImplementation(() => new Promise((_resolve, reject) => (answer = reject)));
    await openNew();
    await type('Search for a place', 'Market');
    await flush();
    await switchUser('user-2');
    await act(async () => answer(new ApiError('http', 404, 'x', { detail: 'Trip not found.' })));
    await flush();
    expect(screen.queryByText(/This trip is no longer accessible/)).toBeNull();
    // The late answer was not kept for the account that left.
    const held = client.getQueryCache().findAll({ queryKey: ['places', 'user-1'] });
    expect(held.filter((query) => query.state.data !== undefined)).toEqual([]);
  });

  it('aborts a search in flight when the dialog is closed', async () => {
    searchMock.mockImplementation(() => new Promise(() => {}));
    await openNew();
    await type('Search for a place', 'Market');
    await flush();
    await press('Cancel');
    await flush();
    expect(searchMock.mock.calls[0][2].aborted).toBe(true);
  });

  it('credits a saved pin that has no attribution of its own', async () => {
    pinnedDinner({ place: marketPlace });
    await open();
    expect(screen.getByRole('link', { name: 'Powered by Geoapify' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '© OpenStreetMap contributors' })).toBeTruthy();
  });

  it('treats a search that finds the trip gone like any lost access', async () => {
    searchMock.mockRejectedValue(new ApiError('http', 404, 'x', { detail: 'Trip not found.' }));
    await openNew();
    await type('Search for a place', 'Market');
    await flush();
    expect(await screen.findByText(/This trip is no longer accessible to you/)).toBeTruthy();
  });

  it('drops a search in flight when the account changes', async () => {
    searchMock.mockImplementation(() => new Promise(() => {}));
    await openNew();
    await type('Search for a place', 'Market');
    await flush();
    const signal: AbortSignal = searchMock.mock.calls[0][2];
    await switchUser('user-2');
    await flush();
    expect(signal.aborted).toBe(true);
    expect(screen.queryByDisplayValue('Market')).toBeNull();
  });

  it('credits saved locations under the itinerary, and only when there are any', async () => {
    await open();
    expect(screen.queryByText('Location data:')).toBeNull();
    await cleanup();
    clearQueryClient(client);
    client = createQueryClient({ retryDelay: 0 });
    seedCurrentUsers(client);
    pinnedDinner();
    await open();
    expect(screen.getByText('Location data:')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Powered by Geoapify' })).toBeTruthy();
    expect(screen.getByRole('link', { name: towerPlace.attribution! })).toBeTruthy();
  });
});

describe('itinerary workspace: list and map', () => {
  const at = (latitude: number, longitude: number) => ({
    latitude,
    longitude,
    source: 'GEOAPIFY' as const,
    placeId: null,
    attribution: null,
  });
  const SPLIT = 1000;
  const NARROW = 360;
  const tomorrow = activity('castle', 'Castle', { date: '2099-03-13', place: at(4, 4) });

  beforeEach(() => {
    mockMapSupported = true;
    mockMapProps = null;
    mockMapMounts = 0;
    server = [
      { ...breakfast, place: at(1, 1) },
      { ...dinner, place: at(2, 2) },
      { ...walk, place: at(2, 2) },
      { ...idea, place: at(3, 3) },
      tomorrow,
      stray,
    ];
    updateMock.mockImplementation(async (_t, id, input) => {
      const { version: _version, ...changes } = input;
      return onServer(id, changes);
    });
  });
  afterEach(() => {
    mockMapSupported = false;
    jest.restoreAllMocks();
  });

  /** The section is as wide as this: jsdom and the test renderer have no layout. */
  const room = (width: number) =>
    fireEvent(screen.getByTestId('itinerary-workspace'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width, height: 600 } },
    });
  const openAt = async (width: number, url = ITINERARY) => {
    await open(url);
    await room(width);
  };
  const split = () => openAt(SPLIT);
  const narrow = () => openAt(NARROW);

  const map = () => screen.queryByTestId('trip-map');
  const mapAnywhere = () => screen.queryByTestId('trip-map', { includeHiddenElements: true });
  const places = () => mockMapProps!.places.map((p) => p.entries.map((e) => e.activityId));
  const button = (name: string | RegExp) => screen.queryByRole('button', { name });
  const selected = () => mockMapProps!.selectedId;
  const marker = (key: string) => act(async () => mockMapProps!.onPressPlace(key));
  const view = (name: 'List' | 'Map') => fireEvent.press(screen.getByRole('radio', { name }));
  const scope = (name: 'Selected day' | 'Whole trip') =>
    fireEvent.press(screen.getByRole('radio', { name }));
  const day = (name: RegExp) => fireEvent.press(screen.getByRole('tab', { name }));
  const showOnMap = (title: string) =>
    fireEvent.press(screen.getByRole('button', { name: new RegExp(`^Show ${title} on map`) }));
  const cardChosen = (title: string) =>
    screen.getByRole('button', { name: new RegExp(`^Show ${title} on map`) }).props[
      'aria-pressed'
    ] === true;
  const summary = () => screen.queryByLabelText('Selected activity');
  const KEY = { breakfast: '1.000000,1.000000', shared: '2.000000,2.000000' };
  const path = () => expect(screen);

  it('shows the list and the map side by side where there is room', async () => {
    await split();
    expect(map()).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Actions for Breakfast' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Map' })).toBeNull();
    expect(button('Show map')).toBeNull();
    expect(mockMapProps!.visible).toBe(true);
    expect(places()).toEqual([['breakfast'], ['dinner', 'walk']]);
    // No second copy of the itinerary under the map until it is asked for.
    expect(button(/^Select 1\./)).toBeNull();
  });

  it('splits from 900 of its own width, not below', async () => {
    await openAt(899);
    expect(screen.getByRole('radio', { name: 'List' })).toBeTruthy();
    expect(mapAnywhere()).toBeNull();
    await room(900);
    expect(screen.queryByRole('radio', { name: 'List' })).toBeNull();
    expect(map()).toBeTruthy();
  });

  it('starts on the list where there is room for one, with no map made', async () => {
    await narrow();
    expect(screen.getByRole('radio', { name: 'List', checked: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Actions for Breakfast' })).toBeTruthy();
    expect(mapAnywhere()).toBeNull();
    expect(mockMapMounts).toBe(0);
  });

  it('switches to the map and back without losing the day, the scope or reading again', async () => {
    await narrow();
    await day(/13 March/);
    const reads = listMock.mock.calls.length;

    await view('Map');
    expect(map()).toBeTruthy();
    expect(button('Actions for Castle')).toBeNull();
    expect(screen.getByRole('tab', { name: /13 March/, selected: true })).toBeTruthy();
    path().toHaveSearchParams(expect.objectContaining({ view: 'map', day: '2099-03-13' }));
    await scope('Whole trip');

    await view('List');
    expect(map()).toBeNull();
    expect(mapAnywhere()).toBeTruthy();
    expect(mockMapProps!.visible).toBe(false);
    expect(screen.getByRole('button', { name: 'Actions for Castle' })).toBeTruthy();
    path().toHavePathnameWithParams('/trips/t1?section=itinerary&day=2099-03-13');

    await view('Map');
    expect(screen.getByRole('radio', { name: 'Whole trip', checked: true })).toBeTruthy();
    expect(mockMapMounts).toBe(1);
    expect(listMock).toHaveBeenCalledTimes(reads);
    expect(router.canGoBack()).toBe(false);
  });

  it('restores the map view and the day from the address', async () => {
    await openAt(NARROW, `${ITINERARY}&day=2099-03-13&view=map`);
    expect(screen.getByRole('radio', { name: 'Map', checked: true })).toBeTruthy();
    expect(places()).toEqual([['castle']]);
  });

  it('keeps the view across the trip’s sections', async () => {
    // A tablet: section tabs above a list and a map shown one at a time.
    const window = Dimensions.get('window');
    Dimensions.set({ window: { ...window, width: 820 } });
    try {
      await narrow();
      await view('Map');
      await openSection('Overview');
      await openSection('Itinerary');
      path().toHaveSearchParams(expect.objectContaining({ view: 'map' }));
      expect(screen.getByRole('radio', { name: 'Map', checked: true })).toBeTruthy();
    } finally {
      Dimensions.set({ window });
    }
  });

  it('keeps the trip’s bar while the map view is loading or failed, with no List switch to lead back', async () => {
    let fail: (error: Error) => void = () => {};
    listMock.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    await renderRouter(routes, { initialUrl: `${ITINERARY}&view=map` });
    expect(await screen.findByText('Loading itinerary')).toBeTruthy();
    expect(screen.getByLabelText('Trip sections')).toBeTruthy();
    await act(async () => fail(http(500)));
    expect(await screen.findByText('Could not load the itinerary')).toBeTruthy();
    expect(screen.getByLabelText('Trip sections')).toBeTruthy();
    await openSection('Overview');
    expect(currentSection()).toBe('Overview');
  });

  it('gives a phone’s map the screen: the trip’s bar goes, and comes back with the list', async () => {
    await narrow();
    expect(screen.getByLabelText('Trip sections')).toBeTruthy();
    await view('Map');
    // Kept mounted, not shown: nothing floats over the map or its credits.
    expect(screen.queryByLabelText('Trip sections')).toBeNull();
    expect(screen.getByLabelText('Trip sections', { includeHiddenElements: true })).toBeTruthy();
    await view('List');
    expect(screen.getByLabelText('Trip sections')).toBeTruthy();
  });

  it('keeps one map, its scope and its selection across a change of layout', async () => {
    await split();
    await scope('Whole trip');
    await showOnMap('Breakfast');
    await room(NARROW);
    expect(screen.getByRole('radio', { name: 'List', checked: true })).toBeTruthy();
    expect(mockMapProps!.visible).toBe(false);
    await view('Map');
    expect(selected()).toBe('breakfast');
    await room(SPLIT);
    expect(screen.getByRole('radio', { name: 'Whole trip', checked: true })).toBeTruthy();
    expect(selected()).toBe('breakfast');
    expect(mockMapMounts).toBe(1);
  });

  const widthOf = (match: (props: Record<string, unknown>) => boolean) =>
    StyleSheet.flatten(screen.container.queryAll((node) => match(node.props))[0].props.style)
      .maxWidth;
  const pageWidth = () => widthOf((props) => props.role === 'main');
  /** The section's panel: tied to its tab on wide screens, a named region on phones. */
  const sectionWidth = (name: string) => {
    const tab = screen.queryByRole('tab', { name });
    if (tab) return widthOf((props) => props.id === tab.props['aria-controls']);
    return widthOf((props) => props.role === 'region' && props['aria-label'] === name);
  };

  /** Whether the reload button is on the insights' row. */
  const reloadBesideInsights = () =>
    within(screen.getByTestId('insights-row')).queryByRole('button', {
      name: 'Reload itinerary',
    }) !== null;
  /** The column that holds the section tabs (and the notices above them). */
  const tabsColumnWidth = () => {
    let node = screen.getByTestId('trip-tabs').parent!;
    while (StyleSheet.flatten(node.props.style)?.maxWidth === undefined) node = node.parent!;
    return StyleSheet.flatten(node.props.style).maxWidth;
  };

  it('puts the insights, the trip’s count and reload on one row beside the map', async () => {
    await split();
    expect(reloadBesideInsights()).toBe(true);
    expect(screen.getByText('6 in trip')).toBeTruthy();
    const reads = listMock.mock.calls.length;
    await fireEvent.press(screen.getByRole('button', { name: 'Reload itinerary' }));
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(reads + 1));
    // A phone: the switch and the count on one row, the insights on the next.
    await room(NARROW);
    expect(reloadBesideInsights()).toBe(false);
    expect(screen.getByTestId('insights-row')).toBeTruthy();
  });

  it('starts in the layout the window leaves room for, before the section is measured', async () => {
    const window = Dimensions.get('window');
    Dimensions.set({ window: { ...window, width: 1366 } });
    try {
      await open();
      // No layout event yet: the list and the map are already side by side.
      expect(screen.queryByRole('radio', { name: 'Map' })).toBeNull();
      expect(map()).toBeTruthy();
      expect(screen.getByText('6 in trip')).toBeTruthy();
    } finally {
      Dimensions.set({ window });
    }
  });

  it('shares one row between the view switch, the insights, the count and reload on a tablet', async () => {
    await openAt(700);
    expect(reloadBesideInsights()).toBe(true);
    expect(
      within(screen.getByTestId('insights-row')).getByRole('radio', { name: 'Map' }),
    ).toBeTruthy();
    expect(screen.getByText('6 in trip')).toBeTruthy();
  });

  it('hides the insights with the map alone, keeping the way back to the list', async () => {
    await narrow();
    await view('Map');
    expect(screen.queryByTestId('insights-row')).toBeNull();
    expect(screen.getByRole('radio', { name: 'List' })).toBeTruthy();
  });

  it('keeps header, tabs and itinerary in one workspace, other sections centred inside it', async () => {
    const window = Dimensions.get('window');
    Dimensions.set({ window: { ...window, width: 1366 } });
    try {
      await split();
      const widths: Record<string, unknown> = {};
      for (const name of ['Overview', 'Members', 'Itinerary']) {
        await openSection(name);
        // The destination under the title, so that the tabs stay at one height.
        expect(screen.getAllByText('Lisbon, Portugal').length).toBeGreaterThan(0);
        // One page for every section: the header and the tabs never move.
        expect(pageWidth()).toBe(WORKSPACE_MAX_WIDTH);
        // The header and the tabs share the workspace's edges with the itinerary.
        expect(tabsColumnWidth()).toBe(WORKSPACE_MAX_WIDTH);
        widths[name] = sectionWidth(name);
      }
      expect(widths).toEqual({
        Overview: MAX_CONTENT_WIDTH,
        Members: MAX_CONTENT_WIDTH,
        Itinerary: undefined,
      });
    } finally {
      Dimensions.set({ window });
    }
  });

  it('keeps the itinerary to the usual width where there is no map renderer', async () => {
    mockMapSupported = false;
    await openAt(SPLIT);
    expect(pageWidth()).toBe(WORKSPACE_MAX_WIDTH);
    expect(sectionWidth('Itinerary')).toBe(MAX_CONTENT_WIDTH);
    expect(screen.getByText('6 in trip')).toBeTruthy();
  });

  it('keeps the list only where there is no map renderer', async () => {
    mockMapSupported = false;
    await openAt(SPLIT, `${ITINERARY}&view=map`);
    expect(mapAnywhere()).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Map' })).toBeNull();
    expect(button(/on map/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Actions for Breakfast' })).toBeTruthy();
    await room(NARROW);
    expect(screen.queryByRole('radio', { name: 'Map' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Actions for Breakfast' })).toBeTruthy();
  });

  it('beside the map, selects with the card itself, whose controls stay apart from it', async () => {
    await split();
    const body = screen.getByRole('button', { name: 'Show Breakfast on map, marker 1' });
    // The card's text is the button: no other control inside it, none of them inside another.
    expect(within(body).queryAllByRole(/^(button|checkbox|link)$/)).toHaveLength(0);
    const done = screen.getByRole('checkbox', { name: 'Mark Breakfast as completed' });
    expect(within(done).queryAllByRole('button')).toHaveLength(0);
    await fireEvent.press(body);
    expect(selected()).toBe('breakfast');
    expect(body.props['aria-pressed']).toBe(true);
    // The box and the menu do their own work, and do not select.
    await fireEvent.press(actions('Fado dinner'));
    expect(selected()).toBe('breakfast');
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('keeps a small map button on cards where the map is shown on its own', async () => {
    await narrow();
    const show = screen.getByRole('button', { name: 'Show Breakfast on map, marker 1' });
    expect(within(show).queryByText('Breakfast')).toBeNull();
    await fireEvent.press(show);
    expect(screen.getByRole('radio', { name: 'Map', checked: true })).toBeTruthy();
    expect(selected()).toBe('breakfast');
  });

  it('offers a map action only for activities the map can draw, with their numbers', async () => {
    server = [
      { ...breakfast, place: at(1, 1), status: 'COMPLETED' },
      { ...dinner, place: at(2, 2), status: 'CANCELLED' },
      { ...walk, place: at(89, 1) },
      activity('manual', 'Manual', { locationName: 'Somewhere' }),
      { ...idea, place: at(3, 3) },
    ];
    await split();
    expect(button('Show Breakfast on map, marker 1')).toBeTruthy();
    expect(button(/Show Fado dinner on map/)).toBeNull();
    expect(button(/Show Old town walk on map/)).toBeNull();
    expect(button(/Show Manual on map/)).toBeNull();
    // Not on the map as it is now: no number.
    expect(button('Show Surf lesson on map')).toBeTruthy();
    expect(screen.getByText('Manual')).toBeTruthy();
    await scope('Whole trip');
    expect(button('Show Surf lesson on map, marker 2')).toBeTruthy();
  });

  it('selects from a card beside the map, again if asked again', async () => {
    await split();
    await showOnMap('Breakfast');
    expect(selected()).toBe('breakfast');
    expect(cardChosen('Breakfast')).toBe(true);
    expect(screen.getByText('Selected: 1. Breakfast')).toBeTruthy();
    expect(summary()).toBeNull();
    const once = mockMapProps!.selectionRequest;
    const fitted = mockMapProps!.fitKey;
    await showOnMap('Breakfast');
    expect(mockMapProps!.selectionRequest).toBe(once + 1);
    expect(mockMapProps!.fitKey).toBe(fitted);
    path().toHavePathname('/trips/t1');
  });

  it('widens the map to the whole trip for a card it is not showing', async () => {
    await split();
    await showOnMap('Surf lesson');
    expect(screen.getByRole('radio', { name: 'Whole trip', checked: true })).toBeTruthy();
    expect(selected()).toBe('idea');
  });

  it('goes to the map from a card on a narrow screen, with the summary', async () => {
    await narrow();
    await showOnMap('Fado dinner');
    expect(screen.getByRole('radio', { name: 'Map', checked: true })).toBeTruthy();
    expect(selected()).toBe('dinner');
    path().toHaveSearchParams(expect.objectContaining({ view: 'map' }));
    const card = within(summary()!);
    expect(card.getByText('2. Fado dinner')).toBeTruthy();
    expect(card.getByText('Alfama')).toBeTruthy();
    expect(card.getByText(/Food.*12 Mar.*22:00 – 01:00.*Planned/)).toBeTruthy();
  });

  it('selects a card from its marker, without opening anything', async () => {
    await split();
    await marker(KEY.breakfast);
    expect(selected()).toBe('breakfast');
    expect(cardChosen('Breakfast')).toBe(true);
    expect(cardChosen('Fado dinner')).toBe(false);
    path().toHavePathname('/trips/t1');
  });

  it('turns to the day of a marker from another day, keeping the whole trip', async () => {
    await split();
    await scope('Whole trip');
    await marker('4.000000,4.000000');
    path().toHaveSearchParams(expect.objectContaining({ day: '2099-03-13' }));
    expect(screen.getByRole('radio', { name: 'Whole trip', checked: true })).toBeTruthy();
    expect(selected()).toBe('castle');
    expect(cardChosen('Castle')).toBe(true);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('leaves the day alone for unscheduled markers, and on a narrow screen for any', async () => {
    await split();
    await day(/13 March/);
    await scope('Whole trip');
    await marker('3.000000,3.000000');
    expect(cardChosen('Surf lesson')).toBe(true);
    path().toHaveSearchParams(expect.objectContaining({ day: '2099-03-13' }));

    await room(NARROW);
    await view('Map');
    await marker(KEY.breakfast);
    expect(selected()).toBe('breakfast');
    path().toHaveSearchParams(expect.objectContaining({ day: '2099-03-13' }));
    expect(within(summary()!).getByText('1. Breakfast')).toBeTruthy();
  });

  it('asks which one at a shared marker, and each can be chosen', async () => {
    await split();
    await marker(KEY.shared);
    expect(screen.getByText('2 activities at this place')).toBeTruthy();
    expect(selected()).toBeNull();
    await fireEvent.press(button(/^Select 3\./)!);
    expect(selected()).toBe('walk');
    expect(cardChosen('Old town walk')).toBe(true);
    await fireEvent.press(button(/^Select 2\./)!);
    expect(selected()).toBe('dinner');
    await press('Close list');
    expect(screen.queryByText('2 activities at this place')).toBeNull();
    expect(selected()).toBe('dinner');
  });

  it('offers the places of the map as a list only when asked, and closes it on a choice', async () => {
    await narrow();
    await view('Map');
    expect(button(/^Select/)).toBeNull();
    await press('Activities on the map (3)');
    expect(screen.getAllByRole('button', { name: /^Select/ })).toHaveLength(3);
    await fireEvent.press(button(/^Select 1\./)!);
    expect(selected()).toBe('breakfast');
    expect(button(/^Select/)).toBeNull();
    await press('Clear selection');
    expect(selected()).toBeNull();
    expect(summary()).toBeNull();
  });

  it('edits from the summary and comes back to the same map', async () => {
    await narrow();
    await day(/13 March/);
    await showOnMap('Castle');
    await press('Edit Castle');
    await screen.findByRole('header', { name: 'Edit activity' });
    path().toHaveSearchParams(expect.objectContaining({ view: 'map', day: '2099-03-13' }));
    await press('Cancel');
    await waitFor(() => path().toHavePathname('/trips/t1'));
    path().toHaveSearchParams(expect.objectContaining({ view: 'map', day: '2099-03-13' }));
    expect(selected()).toBe('castle');
    expect(mockMapMounts).toBe(1);
  });

  it('forgets a selection that is deleted, cancelled or loses its pin', async () => {
    deleteMock.mockImplementation(async (_t, id) => {
      server = server.filter((a) => a.id !== id);
    });
    await split();
    await showOnMap('Breakfast');
    await chooseStatus('Cancelled', 'Breakfast');
    await waitFor(() => expect(selected()).toBeNull());
    expect(places()).toEqual([['dinner', 'walk']]);

    await showOnMap('Old town walk');
    await menuAction('Delete', 'Old town walk');
    await press('Delete activity');
    await waitFor(() => expect(places()).toEqual([['dinner']]));
    expect(selected()).toBeNull();

    await showOnMap('Fado dinner');
    onServer('dinner', { place: null });
    await press('Reload itinerary');
    await waitFor(() => expect(places()).toEqual([]));
    expect(selected()).toBeNull();
    // It does not come back by itself with its pin.
    onServer('dinner', { place: at(2, 2) });
    await press('Reload itinerary');
    await waitFor(() => expect(places()).toEqual([['dinner']]));
    expect(selected()).toBeNull();
  });

  it('frames again for another day or scope, never for a selection or a reload', async () => {
    await split();
    const first = mockMapProps!.fitKey;
    await marker(KEY.breakfast);
    onServer('walk', { status: 'CANCELLED' });
    await press('Reload itinerary');
    await waitFor(() => expect(places()).toEqual([['breakfast'], ['dinner']]));
    expect(mockMapProps!.fitKey).toBe(first);
    await day(/13 March/);
    expect(mockMapProps!.fitKey).not.toBe(first);
    expect(selected()).toBeNull();
    await scope('Whole trip');
    const whole = mockMapProps!.fitKey;
    await day(/12 March/);
    expect(mockMapProps!.fitKey).toBe(whole);
    await press('Show all places');
    expect(mockMapProps!.fitKey).not.toBe(whole);
  });

  it('keeps the credits of saved places on screen with the map', async () => {
    server = [{ ...breakfast, place: { ...at(1, 1), attribution: 'A saved source' } }];
    await narrow();
    await view('Map');
    expect(screen.getByText('Location data:')).toBeTruthy();
    expect(screen.getByText('A saved source')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Powered by Geoapify' })).toBeTruthy();
  });

  it('carries nothing of the map to another account', async () => {
    await split();
    await scope('Whole trip');
    await showOnMap('Breakfast');
    await switchUser('user-2');
    // The other account reads the trip for itself, and its page is measured anew.
    await screen.findByTestId('itinerary-workspace');
    await room(SPLIT);
    expect(screen.getByRole('radio', { name: 'Selected day', checked: true })).toBeTruthy();
    expect(selected()).toBeNull();
  });

  it('keeps its day, selection and camera while another section is looked at', async () => {
    await split();
    await day(/13 March/);
    await showOnMap('Castle');
    const fitted = mockMapProps!.fitKey;

    await openSection('Overview');
    expect(mockMapProps!.visible).toBe(false);
    expect(mockMapProps!.fitKey).toBe(fitted);
    expect(selected()).toBe('castle');
    expect(places()).toEqual([['castle']]);

    await openSection('Itinerary');
    expect(mockMapProps!.visible).toBe(true);
    expect(mockMapProps!.fitKey).toBe(fitted);
    expect(selected()).toBe('castle');
    expect(mockMapMounts).toBe(1);
  });

  it('leaves the day alone for a marker outside the trip dates, and says where it is', async () => {
    server = [...server.filter((a) => a.id !== 'stray'), { ...stray, place: at(5, 5) }];
    await split();
    await day(/13 March/);
    await scope('Whole trip');
    await marker('5.000000,5.000000');
    path().toHaveSearchParams(expect.objectContaining({ day: '2099-03-13' }));
    expect(cardChosen('Day trip to Sintra')).toBe(true);

    await room(NARROW);
    await view('Map');
    expect(within(summary()!).getByText(/Outside the trip dates, /)).toBeTruthy();
    await marker('3.000000,3.000000');
    expect(within(summary()!).getByText(/Unscheduled/)).toBeTruthy();
  });

  it('turns to the day of an activity chosen from the map’s list', async () => {
    await split();
    await scope('Whole trip');
    await fireEvent.press(button(/^Activities on the map/)!);
    await fireEvent.press(button(/^Select \d\. Castle/)!);
    path().toHaveSearchParams(expect.objectContaining({ day: '2099-03-13' }));
    expect(cardChosen('Castle')).toBe(true);
  });

  it('lets a shared marker take the place of the list, until it is not shared', async () => {
    await narrow();
    await view('Map');
    await fireEvent.press(button(/^Activities on the map/)!);
    await marker(KEY.shared);
    expect(screen.getByText('2 activities at this place')).toBeTruthy();
    await press('Close list');
    // The list of everything does not come back by itself.
    expect(button(/^Select/)).toBeNull();

    await marker(KEY.shared);
    await fireEvent.press(button(/^Select 3\./)!);
    expect(within(summary()!).getByText('3. Old town walk')).toBeTruthy();
    onServer('walk', { status: 'CANCELLED' });
    await press('Reload itinerary');
    await waitFor(() => expect(screen.queryByText('2 activities at this place')).toBeNull());
  });

  it('keeps the view after a save, and for a dialog opened from its address', async () => {
    await narrow();
    await day(/13 March/);
    await showOnMap('Castle');
    await press('Edit Castle');
    await screen.findByRole('header', { name: 'Edit activity' });
    expect(mockMapProps!.visible).toBe(true);
    await type('Title', 'Old castle');
    await press('Save changes');
    await waitFor(() => path().toHavePathname('/trips/t1'));
    path().toHaveSearchParams(expect.objectContaining({ view: 'map', day: '2099-03-13' }));
    expect(selected()).toBe('castle');

    await act(async () => router.push('/trips/t1/activities/castle?day=2099-03-13&view=map'));
    await screen.findByRole('header', { name: 'Edit activity' });
    await press('Cancel');
    await waitFor(() => path().toHavePathname('/trips/t1'));
    path().toHaveSearchParams(expect.objectContaining({ view: 'map', day: '2099-03-13' }));
    expect(hrefs.editActivityHref('t1', 'a', '2099-03-13', 'map')).toBe(
      '/trips/t1/activities/a?day=2099-03-13&view=map',
    );
  });

  it('follows completing, reordering and moving to another day', async () => {
    server = [
      { ...walk, place: at(1, 1), position: 0 },
      activity('swim', 'Swim', { place: at(2, 2), position: 1 }),
    ];
    reorderMock.mockImplementation(async (_t, input) => {
      server = server.map((a) => ({ ...a, position: input.activityIds.indexOf(a.id) }));
      return server;
    });
    await split();
    await showOnMap('Swim');
    expect(button('Show Swim on map, marker 2')).toBeTruthy();
    await fireEvent(screen.getByLabelText('Reorder Swim'), 'accessibilityAction', {
      nativeEvent: { actionName: 'decrement' },
    });
    await waitFor(() => expect(button('Show Swim on map, marker 1')).toBeTruthy());
    expect(places()).toEqual([['swim'], ['walk']]);

    await chooseStatus('Completed', 'Swim');
    await waitFor(() => expect(mockMapProps!.places[0].entries[0].completed).toBe(true));
    expect(selected()).toBe('swim');

    onServer('swim', { date: '2099-03-13' });
    await press('Reload itinerary');
    await waitFor(() => expect(places()).toEqual([['walk']]));
    expect(selected()).toBeNull();
  });

  it('follows what the form saves: a new pinned activity, then its pin removed', async () => {
    (searchPlaces as jest.Mock).mockResolvedValue({
      items: [
        {
          name: 'Market',
          address: 'Market, Lisbon',
          category: null,
          resultType: 'amenity',
          city: 'Lisbon',
          country: 'Portugal',
          place: at(5, 5),
        },
      ],
      attribution: [{ text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' }],
    });
    createMock.mockImplementation(async (_t, input) => {
      const created = activity('lunch', input.title, { ...input, position: 9 });
      server = [...server, created];
      return created;
    });
    const MARKET = '5.000000,5.000000';
    const keys = () => mockMapProps!.places.map((p) => p.key);
    await split();
    expect(keys()).not.toContain(MARKET);

    await press('Add activity to this day');
    await type('Title', 'Lunch');
    await type('Search for a place', 'Market');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    await press(/^Market,/);
    await press('Add activity');
    await waitFor(() => expect(keys()).toContain(MARKET));
    await waitFor(() => path().toHavePathname('/trips/t1'));

    await showOnMap('Lunch');
    expect(selected()).toBe('lunch');
    await menuAction('Edit', 'Lunch');
    await screen.findByRole('header', { name: 'Edit activity' });
    await press('Remove map location');
    await press('Save changes');
    await waitFor(() => expect(keys()).not.toContain(MARKET));
    expect(selected()).toBeNull();
    expect(button(/Show Lunch on map/)).toBeNull();
    expect(mockMapMounts).toBe(1);
  });

  // Phase 6.8, "failure 360": the path of that check. The map here is a stand-in with no failure and
  // the renderer has no layout: the failed map is tripMap.dom.test, covering was a browser check.
  it('keeps the cards’ actions working after going from the map back to the list', async () => {
    await narrow();
    await view('Map');
    await view('List');
    expect(map()).toBeNull();
    expect(mockMapProps!.visible).toBe(false);

    await chooseStatus('Completed', 'Breakfast');
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    await menuAction('Edit', 'Fado dinner');
    await screen.findByRole('header', { name: 'Edit activity' });
    await press('Cancel');
    await waitFor(() => path().toHavePathname('/trips/t1'));

    await view('Map');
    expect(map()).toBeTruthy();
    expect(mockMapProps!.visible).toBe(true);
    expect(mockMapMounts).toBe(1);
  });

  it('takes the map away with a trip that is gone', async () => {
    await split();
    expect(map()).toBeTruthy();
    tripGone = true;
    await press('Reload itinerary');
    await waitFor(() => expect(mapAnywhere()).toBeNull());
  });

  it('keeps one day strip in each layout, and the map as the day’s panel when alone', async () => {
    const tabs = () => screen.getAllByRole('tab', { name: /^Day \d/ });
    const panelRole = () => {
      const id = screen.getByRole('tab', { name: /^Day 1,/ }).props['aria-controls'];
      return screen.container.queryAll(
        (node) => node.props.id === id && node.props.role === 'tabpanel',
      ).length;
    };
    await narrow();
    expect([tabs().length, panelRole()]).toEqual([7, 1]);
    await view('Map');
    expect([tabs().length, panelRole()]).toEqual([7, 1]);
    await room(SPLIT);
    expect([tabs().length, panelRole()]).toEqual([7, 1]);
  });

  it('is told it is not visible when the address is not this trip', async () => {
    // The test navigator unmounts other screens, which the app's tabs do not: the rule is faked.
    const rule = jest.spyOn(hrefs, 'isTripPath').mockReturnValue(false);
    await split();
    expect(mockMapProps!.visible).toBe(false);
    expect(rule).toHaveBeenCalledWith('/trips/t1', 't1');
  });

  it.each([
    ['/trips/t1', true],
    ['/trips/t1/edit', true],
    ['/trips/t1/activities/new', true],
    ['/trips/t1/activities/a1', true],
    ['/trips/t10', false],
    ['/trips/t2', false],
    ['/profile', false],
    ['/', false],
  ])('counts %s as being on trip t1: %s', (address, on) => {
    expect(hrefs.isTripPath(address, 't1')).toBe(on);
  });

  it('writes the view into the addresses of the itinerary and its dialogs', () => {
    expect(hrefs.itineraryHref('t1')).toBe('/trips/t1?section=itinerary');
    expect(hrefs.itineraryHref('t1', '2099-03-13', 'map')).toBe(
      '/trips/t1?section=itinerary&day=2099-03-13&view=map',
    );
    expect(hrefs.newActivityHref('t1', null, null, 'map')).toBe(
      '/trips/t1/activities/new?view=map',
    );
    expect(hrefs.editActivityHref('t1', 'a', null)).toBe('/trips/t1/activities/a');
    expect([hrefs.parseView('map'), hrefs.parseView('grid'), hrefs.parseView(undefined)]).toEqual([
      'map',
      'list',
      'list',
    ]);
  });
});

describe('ordering by the drag handle', () => {
  const DAY = '2099-03-12';
  const a = activity('a', 'Alpha', { position: 0 });
  const b = activity('b', 'Bravo', { position: 1 });
  const done = activity('done', 'Done thing', { position: 2, status: 'COMPLETED' });
  const c = activity('c', 'Charlie', { position: 3 });
  const d = activity('d', 'Delta', { position: 4 });
  const gone = activity('gone', 'Gone thing', { position: 5, status: 'CANCELLED' });

  beforeEach(() => {
    server = [a, b, done, c, d, gone, breakfast, dinner, idea];
    reorderMock.mockImplementation(async (_t, input: { activityIds: string[] }) => {
      server = server.map((x) => {
        const position = input.activityIds.indexOf(x.id);
        return position < 0 ? x : { ...x, position };
      });
    });
  });

  const untimed = () => titlesIn('Activities without a time');
  const handle = (title: string) => screen.getByLabelText(`Reorder ${title}`);
  /** What a screen reader's "move down" / "move up" does to a handle. */
  const nudge = (title: string, name: 'increment' | 'decrement') =>
    fireEvent(handle(title), 'accessibilityAction', { nativeEvent: { actionName: name } });

  it('gives a handle to planned, untimed activities only', async () => {
    await open();
    for (const title of ['Alpha', 'Bravo', 'Charlie', 'Delta']) expect(handle(title)).toBeTruthy();
    for (const title of ['Done thing', 'Gone thing', 'Breakfast', 'Fado dinner']) {
      expect(screen.queryByLabelText(`Reorder ${title}`)).toBeNull();
    }
    // One planned activity alone has nothing to be ordered with.
    expect(screen.queryByLabelText('Reorder Surf lesson')).toBeNull();
  });

  it('moves past a completed one, which keeps its place, and sends one request saying what it saw', async () => {
    await open();
    await nudge('Bravo', 'increment');
    await waitFor(() => expect(reorderMock).toHaveBeenCalledTimes(1));
    expect(reorderMock.mock.calls[0][1]).toEqual({
      date: DAY,
      activityIds: ['a', 'c', 'done', 'b', 'd', 'gone'],
      expectedActivityIds: ['a', 'b', 'done', 'c', 'd', 'gone'],
    });
    await waitFor(() =>
      expect(untimed()).toEqual(['Alpha', 'Charlie', 'Done thing', 'Bravo', 'Delta', 'Gone thing']),
    );
  });

  it('does nothing at the ends of the planned ones', async () => {
    await open();
    await nudge('Alpha', 'decrement');
    await nudge('Delta', 'increment');
    expect(reorderMock).not.toHaveBeenCalled();
  });

  it('several moves in a row each send their own order, from what the server then had', async () => {
    await open();
    await nudge('Delta', 'decrement');
    await waitFor(() => expect(reorderMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(untimed().slice(0, 4)).toEqual(['Alpha', 'Bravo', 'Done thing', 'Delta']),
    );
    await nudge('Delta', 'decrement');
    await waitFor(() => expect(reorderMock).toHaveBeenCalledTimes(2));
    expect(reorderMock.mock.calls[1][1]).toEqual({
      date: DAY,
      activityIds: ['a', 'd', 'done', 'b', 'c', 'gone'],
      expectedActivityIds: ['a', 'b', 'done', 'd', 'c', 'gone'],
    });
  });

  it('shows the new order at once, before the server has answered, and keeps no other change', async () => {
    const answer = deferred<void>();
    reorderMock.mockReturnValue(answer.promise);
    await open();
    await nudge('Bravo', 'increment');
    await waitFor(() =>
      expect(untimed()).toEqual(['Alpha', 'Charlie', 'Done thing', 'Bravo', 'Delta', 'Gone thing']),
    );
    // Timed activities and the unscheduled ones are untouched.
    expect(titlesIn('Timed activities')).toEqual(['Breakfast', 'Fado dinner']);
    expect(reorderMock).toHaveBeenCalledTimes(1);
    // A second drag while one is being saved sends nothing.
    await nudge('Delta', 'decrement');
    expect(reorderMock).toHaveBeenCalledTimes(1);
    server = server.map((x) =>
      x.id === 'b' ? { ...x, position: 3 } : x.id === 'c' ? { ...x, position: 1 } : x,
    );
    await act(async () => answer.resolve());
    await waitFor(() => expect(screen.queryByLabelText('Saving Bravo')).toBeNull());
  });

  it('turns off both day actions while an order is being saved, and back on after', async () => {
    const answer = deferred<void>();
    reorderMock.mockReturnValue(answer.promise);
    await open();
    const stateOf = (name: string) =>
      screen.getByRole('button', { name }).props.accessibilityState?.disabled;
    expect(stateOf('Suggest activities')).toBeFalsy();
    expect(stateOf('Add activity to this day')).toBeFalsy();
    await nudge('Bravo', 'increment');
    await waitFor(() => expect(stateOf('Suggest activities')).toBe(true));
    expect(stateOf('Add activity to this day')).toBe(true);
    await act(async () => answer.resolve());
    await waitFor(() => expect(stateOf('Add activity to this day')).toBeFalsy());
    expect(stateOf('Suggest activities')).toBeFalsy();
  });

  it('goes back to what the server has when the save fails, and says so', async () => {
    reorderMock.mockRejectedValue(http(400));
    await open();
    await nudge('Bravo', 'increment');
    await waitFor(() => expect(reorderMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(untimed()).toEqual(['Alpha', 'Bravo', 'Done thing', 'Charlie', 'Delta', 'Gone thing']),
    );
    expect((await screen.findAllByText('Not reordered')).length).toBeGreaterThan(0);
  });

  it('shows what another member did, not its own drop, when the order changed under it (409)', async () => {
    reorderMock.mockImplementation(async () => {
      // Someone else put Delta first meanwhile.
      server = server.map((x) => (x.id === 'd' ? { ...x, position: -1 } : x));
      throw http(409, 'itinerary_changed');
    });
    await open();
    await nudge('Bravo', 'increment');
    expect((await screen.findAllByText(ORDER_CONFLICT_MESSAGE)).length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(untimed()).toEqual(['Delta', 'Alpha', 'Bravo', 'Done thing', 'Charlie', 'Gone thing']),
    );
    expect(reorderMock).toHaveBeenCalledTimes(1);
  });

  it('after an unclear result believes only what it reads', async () => {
    reorderMock.mockRejectedValue(net());
    await open();
    await nudge('Bravo', 'increment');
    expect((await screen.findAllByText(ORDER_UNCERTAIN_MESSAGE)).length).toBeGreaterThan(0);
    expect(untimed()).toEqual(['Alpha', 'Bravo', 'Done thing', 'Charlie', 'Delta', 'Gone thing']);
    expect(reorderMock).toHaveBeenCalledTimes(1);
  });

  it('leaves the status toggle and the menu working, and does not touch statuses or dates', async () => {
    await open();
    await nudge('Bravo', 'increment');
    await waitFor(() => expect(reorderMock).toHaveBeenCalledTimes(1));
    expect(updateMock).not.toHaveBeenCalled();
    await chooseStatus('Completed', 'Alpha');
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][3]).not.toHaveProperty('date');
  });
});
