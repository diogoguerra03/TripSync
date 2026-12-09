/**
 * The bookings section and its dialogs, with the real router, trip page and caches. Only the
 * network (api/*), the session and the tab navigator (a plain Slot) are stand-ins.
 */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Dimensions, Linking } from 'react-native';

import { listActivities } from '@/api/activities';
import * as api from '@/api/bookings';
import { ApiError } from '@/api/client';
import { listMembers } from '@/api/collaboration';
import { getExpenses, getFinance, getSettlements } from '@/api/finance';
import { QueryProvider } from '@/api/QueryProvider';
import * as queryClients from '@/api/queryClient';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import TripBookingEdit from '@/app/(tabs)/trips/[id]/bookings/[bookingId]';
import TripBookingNew from '@/app/(tabs)/trips/[id]/bookings/new';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import { unstable_settings } from '@/app/_layout';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';

import { bookingKeys } from './bookingCache';
import { copyText } from './clipboard';
import {
  CREATE_UNCERTAIN,
  DELETE_UNCERTAIN,
  SAVE_UNCERTAIN,
  STATUS_UNCERTAIN,
  UNLINK_UNCERTAIN,
} from './messages';
import { booking, bookingServer, http, member } from './testServer';
import { currentSection, openSection, sectionNames } from '@/features/trips/sectionNav.testkit';

let mockUserId = 'user-1';
let mockStatus = 'signedIn';
const mockListeners = new Set<() => void>();
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => {
    const key = jest.requireActual('react').useSyncExternalStore(
      (listener: () => void) => {
        mockListeners.add(listener);
        return () => mockListeners.delete(listener);
      },
      () => `${mockStatus}|${mockUserId}`,
    ) as string;
    const [status, id] = key.split('|');
    return { status, user: status === 'signedIn' ? { id } : null };
  },
}));
const setSession = (status: string, id: string) =>
  act(async () => {
    mockStatus = status;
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
jest.mock('@/api/trips', () => ({
  listTrips: jest.fn(),
  getTrip: jest.fn(),
  deleteTrip: jest.fn(),
}));
jest.mock('@/api/me', () => ({
  ...jest.requireActual('@/api/me'),
  getMe: jest.fn(async (_signal: unknown, id: string) =>
    jest.requireActual('@/features/profile/seedCurrentUser').completeMe(id),
  ),
}));
jest.mock('@/api/collaboration', () => ({
  listMembers: jest.fn(),
  listInvitations: jest.fn(async () => []),
  leaveTrip: jest.fn(),
}));
jest.mock('@/api/activities', () => ({
  ...jest.requireActual('@/api/activities'),
  listActivities: jest.fn(),
}));
jest.mock('@/api/finance', () => ({
  ...jest.requireActual('@/api/finance'),
  getExpenses: jest.fn(),
  getFinance: jest.fn(),
  getSettlements: jest.fn(),
}));
jest.mock('@/api/bookings', () => ({
  ...jest.requireActual('@/api/bookings'),
  listBookings: jest.fn(),
  createBooking: jest.fn(),
  updateBooking: jest.fn(),
  deleteBooking: jest.fn(),
}));
jest.mock('./clipboard', () => ({
  canCopy: () => true,
  copyText: jest.fn(async () => true),
}));

const mocked = (fn: unknown) => fn as jest.Mock;
const listMock = mocked(api.listBookings);
const createMock = mocked(api.createBooking);
const updateMock = mocked(api.updateBooking);
const deleteMock = mocked(api.deleteBooking);
const membersMock = mocked(listMembers);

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

const SECRET = {
  ref: 'CONF-SECRET-123',
  url: 'https://booking.example.com/manage?token=URLSECRET',
  notes: 'NOTE-SECRET: gate code 4411',
};

let server = bookingServer();
const net = () => new ApiError('network', 0, 'x');

let client = createQueryClient({ retryDelay: 0 });
function Root() {
  return (
    <QueryProvider>
      <FeedbackProvider>
        <RootNavigator />
      </FeedbackProvider>
    </QueryProvider>
  );
}
const slot = () => {
  const { Slot } = jest.requireActual('expo-router');
  return <Slot />;
};
const routes = {
  _layout: { default: Root, unstable_settings },
  '(auth)/_layout': slot,
  '(auth)/login': () => null,
  '(tabs)/_layout': slot,
  '(tabs)/index': () => null,
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/bookings/new': TripBookingNew,
  '(tabs)/trips/[id]/bookings/[bookingId]': TripBookingEdit,
};

const seed = () => {
  server.state.members = [member('user-1', 'Ana', true), member('user-2', 'Bruno')];
  server.state.activities = [
    { id: 'act-1', title: 'Fado night' },
    { id: 'act-2', title: 'Tram 28' },
  ];
  server.state.expenses = [
    { id: 'exp-1', title: 'Hotel deposit', deleted: false },
    { id: 'exp-2', title: 'Taxi', deleted: false },
  ];
  server.state.bookings = [
    booking('b-flight', 'Flight to Lisbon', {
      category: 'FLIGHT',
      status: 'BOOKED',
      provider: 'TAP',
      confirmationRef: SECRET.ref,
      url: SECRET.url,
      notes: SECRET.notes,
      origin: 'JFK',
      destination: 'LIS',
      startDate: '2027-03-12',
      startTime: '09:00',
      startTimeZone: 'America/New_York',
      endDate: '2027-03-12',
      endTime: '20:30',
      endTimeZone: 'Europe/Lisbon',
    }),
    booking('b-hotel', 'Hotel Alfama', {
      category: 'ACCOMMODATION',
      status: 'BOOKED',
      startDate: '2027-03-12',
      endDate: '2027-03-15',
      locationName: 'Alfama',
    }),
    booking('b-dinner', 'Dinner at Belcanto', {
      category: 'RESTAURANT',
      startDate: '2027-03-13',
      startTime: '20:00',
    }),
    booking('b-train', 'Train to Porto', {
      category: 'TRAIN',
      origin: 'Lisboa',
      destination: 'Porto',
      startDate: '2027-03-14',
      creator: 'user-2',
    }),
    booking('b-pass', 'Museum pass', { status: 'CANCELLED', creator: 'user-2' }),
  ];
};

const wireApi = () => {
  listMock.mockImplementation(async (_t, _s, user: string) => server.list(user));
  createMock.mockImplementation(async (_t, input, user) => server.create(user, input));
  updateMock.mockImplementation(async (_t, id, input, user) => server.update(user, id, input));
  deleteMock.mockImplementation(async (_t, id, user) => server.remove(user, id));
  mocked(listActivities).mockImplementation(
    async () => server.state.activities.map((a) => ({ ...a })) as never,
  );
  mocked(getExpenses).mockImplementation(
    async () =>
      server.state.expenses
        .filter((e) => !e.deleted)
        .map((e) => ({
          id: e.id,
          description: e.title,
          amountMinor: 1250,
          currency: 'EUR',
        })) as never,
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  server = bookingServer();
  seed();
  mockUserId = 'user-1';
  mockStatus = 'signedIn';
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  jest.spyOn(queryClients, 'createQueryClient').mockImplementation(() => client);
  mocked(listTrips).mockResolvedValue([]);
  mocked(getTrip).mockResolvedValue(trip);
  membersMock.mockImplementation(async () => server.state.members.map((m) => ({ ...m })));
  wireApi();
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
});
afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
  clearQueryClient(client);
});

const switchAccount = async (id: string) => {
  await setSession('signedIn', id);
  await flush();
};
const visit = async (url: string) => {
  await act(async () => router.navigate(url as never));
  await flush();
};

const SECTION = '/trips/t1?section=bookings';
const flush = async () => {
  for (let turn = 0; turn < 5; turn++) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
  }
};
const open = async (url = SECTION) => {
  await renderRouter(routes, { initialUrl: url });
  await flush();
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => {
  await fireEvent.press(button(name));
  await flush();
};
const radio = (name: string | RegExp) => screen.getByRole('radio', { name });
const choose = async (name: string | RegExp) => {
  await fireEvent.press(radio(name));
  await flush();
};
const type = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const menu = () => within(screen.getByTestId('menu-modal'));
const menuAction = async (trigger: string, action: string | RegExp) => {
  await press(trigger);
  await fireEvent.press(menu().getByRole('menuitem' as never, { name: action }));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
  await flush();
};
const offered = (name: string | RegExp) => menu().queryByRole('menuitem' as never, { name });
const confirm = async (name: string) => {
  await fireEvent.press(within(screen.getByTestId('alert-dialog')).getByRole('button', { name }));
  await flush();
};
const dialog = () => within(screen.getByTestId('modal-dialog'));
const inDialog = async (name: string | RegExp) => {
  await fireEvent.press(dialog().getByRole('button', { name }));
  await flush();
};
const noDialog = () => expect(screen.queryByTestId('modal-dialog')).toBeNull();
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const text = (value: string | RegExp) => screen.queryAllByText(value).length;
const group = (name: string) => screen.getByLabelText(name);
const cached = () => client.getQueryData<api.BookingDto[]>(bookingKeys.trip(mockUserId, 't1'));

const openNew = async () => {
  await open();
  await press('New booking');
};

describe('the section', () => {
  it('is a section right after Itinerary', async () => {
    await open();
    expect(currentSection()).toBe('Bookings');
    expect(await sectionNames()).toEqual([
      'Overview',
      'Itinerary',
      'Bookings',
      'Expenses',
      'Checklists',
      'Members',
    ]);
    expect(currentSection()).toBe('Bookings');
  });

  it('asks for nothing until it is looked at', async () => {
    await open('/trips/t1');
    expect(listMock).not.toHaveBeenCalled();
  });

  it('groups by start date, the ones without a date last', async () => {
    await open();
    const headings = screen
      .getAllByRole('header' as never)
      .map((h) => h.props.children)
      .filter((c: unknown) => typeof c === 'string');
    const order = ['Fri 12 Mar 2027', 'Sat 13 Mar 2027', 'Sun 14 Mar 2027', 'No date'].map((h) =>
      headings.indexOf(h),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(screen.getByText('5 bookings')).toBeTruthy();
  });

  it('shows a flight as a route with local times, zones and the server duration', async () => {
    await open();
    const card = within(group('Flight: Flight to Lisbon, Booked'));
    expect(card.getByText('JFK → LIS')).toBeTruthy();
    // The day is the heading: the card says only the local times, and the zones once.
    const times = card.getByText('09:00 → 20:30');
    expect(times.props.accessibilityLabel).toBe(
      'Departs Fri 12 Mar 2027, 09:00 America/New_York; Arrives Fri 12 Mar 2027, 20:30 Europe/Lisbon',
    );
    // Seen, not spoken: the times above say their zones in full.
    expect(
      card.getByText('New York time → Lisbon time', { includeHiddenElements: true }),
    ).toBeTruthy();
    expect(text(/Fri 12 Mar 2027, 09:00/)).toBe(0);
    // 09:00 in New York is 14:00 in Lisbon: the server says 6 h 30 min.
    expect(card.getByText('6 h 30 min')).toBeTruthy();
    expect(card.getByText('Flight · TAP')).toBeTruthy();
    expect(card.getByText('Booked')).toBeTruthy();
  });

  it('keeps the full zones, the address and the whole notes in the details', async () => {
    server.state.bookings[0].address = 'Terminal 1, Humberto Delgado Airport';
    server.state.bookings[0].locationName = 'Lisbon airport';
    await open();
    expect(text('America/New_York')).toBe(0);
    expect(text('Terminal 1, Humberto Delgado Airport')).toBe(0);
    const details = button('Details of Flight to Lisbon');
    expect(details.props.accessibilityState.expanded).toBe(false);
    await press('Details of Flight to Lisbon');
    expect(button('Details of Flight to Lisbon').props.accessibilityState.expanded).toBe(true);
    const card = within(group('Flight: Flight to Lisbon, Booked'));
    expect(card.getByText('Departure time zone')).toBeTruthy();
    expect(card.getByText('America/New_York')).toBeTruthy();
    expect(card.getByText('Arrival time zone')).toBeTruthy();
    expect(card.getByText('Europe/Lisbon')).toBeTruthy();
    expect(card.getByText('Terminal 1, Humberto Delgado Airport')).toBeTruthy();
    expect(card.getByText(SECRET.notes)).toBeTruthy();
    await press('Details of Flight to Lisbon');
    expect(text('America/New_York')).toBe(0);
  });

  it('shows a stay with check-in, check-out and nights from the dates, and no duration', async () => {
    await open();
    const card = within(group('Accommodation: Hotel Alfama, Booked'));
    // The check-in day is the heading; the check-out day is said, without the year it shares.
    expect(card.getByText('Check-out Mon 15 Mar')).toBeTruthy();
    expect(card.getByText('3 nights')).toBeTruthy();
    expect(card.queryByText('Duration')).toBeNull();
    expect(card.getByText('Alfama')).toBeTruthy();
  });

  it('shows other categories by title, date and time, never a duration or a stop', async () => {
    await open();
    const card = within(group('Restaurant: Dinner at Belcanto, Planned'));
    expect(card.getByText('20:00').props.accessibilityLabel).toBe('Starts Sat 13 Mar 2027, 20:00');
    expect(card.queryByText('Duration')).toBeNull();
    const train = within(group('Train: Train to Porto, Planned'));
    expect(train.getByText('Lisboa → Porto')).toBeTruthy();
    expect(train.queryByText('Duration')).toBeNull();
    expect(train.queryByText('Arrives')).toBeNull();
  });

  it('shows no duration when only one end has a zone, and none without the server', async () => {
    server.state.bookings = [
      booking('x', 'Half zoned', {
        category: 'FLIGHT',
        startDate: '2027-03-12',
        startTime: '09:00',
        startTimeZone: 'UTC',
        endDate: '2027-03-12',
        endTime: '12:00',
      }),
    ];
    await open();
    expect(text('Duration')).toBe(0);
  });

  it('mutes a cancelled booking without hiding it, and says so in words', async () => {
    await open();
    const card = within(group('Other: Museum pass, Cancelled'));
    expect(card.getByText('Cancelled')).toBeTruthy();
    // Its heading says it has no date; the card does not say it again.
    expect(within(group('Bookings with no date')).getByText('Museum pass')).toBeTruthy();
    expect(text('No date yet')).toBe(0);
  });

  it('names a card without its confirmation reference', async () => {
    await open();
    const names = screen
      .getAllByLabelText(/^(Flight|Accommodation|Restaurant|Train|Other): /)
      .map((g) => g.props['aria-label'] ?? g.props.accessibilityLabel ?? '');
    expect(names).toHaveLength(5);
    expect(names.join('|')).not.toContain(SECRET.ref);
    expect(button(/Copy confirmation reference for Flight to Lisbon/)).toBeTruthy();
  });

  it('copies the reference and says so', async () => {
    await open();
    await press('Copy confirmation reference for Flight to Lisbon');
    expect(copyText).toHaveBeenCalledWith(SECRET.ref);
    expect(screen.getByText('Confirmation reference copied')).toBeTruthy();
  });

  it('says when copying failed', async () => {
    mocked(copyText).mockResolvedValueOnce(false);
    await open();
    await press('Copy confirmation reference for Flight to Lisbon');
    expect(screen.getByText('Could not copy')).toBeTruthy();
  });

  it('shows the host of the link, opens only that https address', async () => {
    await open();
    expect(screen.getByText('booking.example.com')).toBeTruthy();
    expect(text(/token=URLSECRET/)).toBe(0);
    await fireEvent.press(
      screen.getByRole('link' as never, { name: /Open booking link for Flight/ }),
    );
    expect(Linking.openURL).toHaveBeenCalledWith(SECRET.url);
  });

  it.each([
    ['http', 'http://example.com/x'],
    ['javascript', 'javascript:alert(1)'],
    ['credentials', 'https://user:pw@example.com/x'],
    ['an address', 'https://localhost/x'],
  ])('offers no link for a stored %s address', async (_name, url) => {
    server.state.bookings = [booking('x', 'Odd link', { url })];
    await open();
    expect(screen.queryByRole('link' as never, { name: /Open booking link/ })).toBeNull();
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('puts linked records on the card as chips, by title only', async () => {
    server.state.bookings[0].activityId = 'act-1';
    server.state.bookings[1].expenseId = 'exp-1';
    server.state.bookings[2].expenseId = 'exp-1';
    await open();
    expect(screen.getByText('Activity: Fado night')).toBeTruthy();
    // Several bookings may point to one expense.
    expect(text('Expense: Hotel deposit')).toBe(2);
    expect(text(/1\.?250|12[.,]50|EUR/)).toBe(0);
  });

  it('offers one way to add while there are none, and the header action once there are', async () => {
    server.state.bookings = [];
    await open();
    expect(screen.getByText('No bookings yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'New booking' })).toBeNull();
    expect(button('Refresh bookings')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /Flight/ })).toBeNull();
    await press('Add your first booking');
    expect(dialog().getByText('New booking')).toBeTruthy();
  });

  it('offers a retry when nothing could be read', async () => {
    listMock.mockRejectedValue(new ApiError('http', 500, 'x'));
    await open();
    expect(screen.getByText('Could not load the bookings')).toBeTruthy();
    listMock.mockImplementation(async (_t, _s, user: string) => server.list(user));
    await press('Try again');
    expect(screen.getByText('Hotel Alfama')).toBeTruthy();
  });

  it('keeps what it has, and says it is old, when a refresh fails', async () => {
    await open();
    listMock.mockRejectedValue(new ApiError('http', 500, 'x'));
    await press('Refresh bookings');
    expect(screen.getByText('Hotel Alfama')).toBeTruthy();
    expect(screen.getByText("Showing saved bookings. We couldn't refresh them.")).toBeTruthy();
  });

  it('shows what others changed on Refresh', async () => {
    await open();
    server.touch('b-hotel', { title: 'Hotel Lapa' });
    expect(text('Hotel Lapa')).toBe(0);
    await press('Refresh bookings');
    expect(screen.getByText('Hotel Lapa')).toBeTruthy();
  });

  it('reads again on re-entering only after 30 seconds', async () => {
    await open();
    expect(listMock).toHaveBeenCalledTimes(1);
    await openSection('Overview');
    await flush();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    await openSection('Bookings');
    await flush();
    expect(listMock).toHaveBeenCalledTimes(1);
    await openSection('Overview');
    await flush();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(31_000);
    });
    await openSection('Bookings');
    await flush();
    expect(listMock).toHaveBeenCalledTimes(2);
  });
});

describe('filters', () => {
  const pick = async (filter: string | RegExp, option: string | RegExp) => {
    await press(filter);
    await choose(option);
  };

  it('are two compact menus that count, filter on choosing, and say which is chosen', async () => {
    await open();
    expect(text('Category')).toBe(1);
    expect(text('Status')).toBe(1);
    const category = button('Category: all categories');
    expect(category.props.accessibilityState.expanded).toBe(false);
    await press('Category: all categories');
    expect(button('Category: all categories').props.accessibilityState.expanded).toBe(true);
    expect(radio('All categories, 5 bookings').props.accessibilityState.checked).toBe(true);
    expect(radio('Flight, 1 booking')).toBeTruthy();
    // A category with no booking is not offered.
    expect(screen.queryByRole('radio', { name: /^Bus/ })).toBeNull();
    await choose('Train, 1 booking');
    expect(button('Category: Train')).toBeTruthy();
    expect(screen.getByText('Train to Porto')).toBeTruthy();
    expect(text('Hotel Alfama')).toBe(0);
    expect(screen.getByText('1 of 5 bookings')).toBeTruthy();
    await press('Category: Train');
    expect(radio('Train, 1 booking').props.accessibilityState.checked).toBe(true);
  });

  it('filter by status, and the counts of each follow the other', async () => {
    await open();
    await press('Status: any status');
    expect(radio('Any status, 5 bookings').props.accessibilityState.checked).toBe(true);
    expect(radio('Planned, 2 bookings')).toBeTruthy();
    await choose('Booked, 2 bookings');
    expect(screen.getByText('Hotel Alfama')).toBeTruthy();
    expect(text('Museum pass')).toBe(0);
    await press('Category: all categories');
    expect(radio('All categories, 2 bookings')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /^Other/ })).toBeNull();
    await choose('Accommodation, 1 booking');
    await press('Status: Booked');
    expect(radio('Any status, 1 booking')).toBeTruthy();
    await choose('Cancelled, 0 bookings');
    expect(screen.getByText('No bookings match these filters')).toBeTruthy();
  });

  it('says there are no matches, apart from there being no bookings, and clears', async () => {
    await open();
    await pick('Category: all categories', 'Train, 1 booking');
    await pick('Status: any status', 'Booked, 0 bookings');
    expect(screen.getByText('No bookings match these filters')).toBeTruthy();
    expect(text('No bookings yet')).toBe(0);
    expect(button('New booking')).toBeTruthy();
    // One way to clear while nothing matches.
    expect(screen.getAllByRole('button', { name: 'Clear filters' })).toHaveLength(1);
    await press('Clear filters');
    expect(screen.getByText('Hotel Alfama')).toBeTruthy();
    expect(button('Category: all categories')).toBeTruthy();
    expect(button('Status: any status')).toBeTruthy();
  });

  it('offer Clear beside them while they narrow the list', async () => {
    await open();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    await pick('Status: any status', 'Cancelled, 1 booking');
    expect(screen.getByText('Museum pass')).toBeTruthy();
    await press('Clear filters');
    expect(screen.getByText('5 bookings')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('keep offering a chosen category after its last booking goes, with its count', async () => {
    await open();
    await press('Category: all categories');
    await choose('Restaurant, 1 booking');
    await menuAction('Booking actions for Dinner at Belcanto', 'Delete Dinner at Belcanto');
    await confirm('Delete booking');
    expect(screen.getByText('No bookings match these filters')).toBeTruthy();
    await press('Category: Restaurant');
    expect(radio('Restaurant, 0 bookings').props.accessibilityState.checked).toBe(true);
  });

  it('open again once there is no booking left, so the next one is seen', async () => {
    server.state.bookings = server.state.bookings.slice(0, 2);
    await open();
    await press('Category: all categories');
    await choose('Flight, 1 booking');
    for (const title of ['Flight to Lisbon', 'Hotel Alfama']) {
      server.state.bookings = server.state.bookings.filter((b) => b.title !== title);
    }
    await press('Refresh bookings');
    expect(screen.getByText('No bookings yet')).toBeTruthy();
    server.state.bookings = [booking('b-new', 'Train home', { category: 'TRAIN' })];
    await press('Refresh bookings');
    expect(screen.getByText('Train home')).toBeTruthy();
    expect(text('No bookings match these filters')).toBe(0);
  });

  it('are not offered for a single booking', async () => {
    server.state.bookings = server.state.bookings.slice(0, 1);
    await open();
    expect(screen.getByText('1 booking')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Category:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Status:/ })).toBeNull();
  });
});

describe('menus and permissions', () => {
  it('offers Delete only where the server says canDelete', async () => {
    await switchAccount('user-2');
    await open();
    await press('Booking actions for Flight to Lisbon');
    expect(offered('Edit Flight to Lisbon')).toBeTruthy();
    expect(offered('Delete Flight to Lisbon')).toBeNull();
    await fireEvent(screen.getByTestId('menu-modal'), 'requestClose');
    await flushMenu();
    await press('Booking actions for Train to Porto');
    expect(offered('Delete Train to Porto')).toBeTruthy();
  });

  it('offers the owner Delete on every booking', async () => {
    await open();
    await press('Booking actions for Train to Porto');
    expect(offered('Delete Train to Porto')).toBeTruthy();
  });

  it('deletes after confirming, naming the booking', async () => {
    await open();
    await menuAction('Booking actions for Dinner at Belcanto', 'Delete Dinner at Belcanto');
    expect(screen.getByText('Delete this booking?')).toBeTruthy();
    expect(deleteMock).not.toHaveBeenCalled();
    await confirm('Delete booking');
    expect(deleteMock).toHaveBeenCalledWith('t1', 'b-dinner', 'user-1');
    expect(screen.queryByLabelText(/Dinner at Belcanto, Planned/)).toBeNull();
  });

  it('keeps the booking when the confirmation is declined', async () => {
    await open();
    await menuAction('Booking actions for Dinner at Belcanto', 'Delete Dinner at Belcanto');
    await confirm('Keep booking');
    expect(deleteMock).not.toHaveBeenCalled();
    expect(screen.getByText('Dinner at Belcanto')).toBeTruthy();
  });

  it('reads again after a 403 and stops offering Delete', async () => {
    await switchAccount('user-2');
    await open();
    server.state.bookings.find((b) => b.id === 'b-train')!.creator = 'user-1';
    await menuAction('Booking actions for Train to Porto', 'Delete Train to Porto');
    await confirm('Delete booking');
    expect(text(/Only the trip owner or the person who added it/)).toBeGreaterThan(0);
    await press('Booking actions for Train to Porto');
    expect(offered('Delete Train to Porto')).toBeNull();
  });

  it('changes the status from the menu with only the version and the status, and not before the server says so', async () => {
    await open();
    const gate = deferred<api.BookingDto>();
    updateMock.mockImplementationOnce(() => gate.promise);
    await menuAction('Booking actions for Dinner at Belcanto', 'Mark Dinner at Belcanto as booked');
    expect(updateMock).toHaveBeenCalledWith(
      't1',
      'b-dinner',
      { version: 0, status: 'BOOKED' },
      'user-1',
    );
    expect(group('Restaurant: Dinner at Belcanto, Planned')).toBeTruthy();
    await act(async () => {
      gate.resolve(server.update('user-1', 'b-dinner', { version: 0, status: 'BOOKED' }));
    });
    await flush();
    expect(group('Restaurant: Dinner at Belcanto, Booked')).toBeTruthy();
  });

  it('says so, and keeps the status, when the change is refused after someone else changed it', async () => {
    await open();
    server.touch('b-dinner', { notes: 'x' });
    await menuAction('Booking actions for Dinner at Belcanto', 'Mark Dinner at Belcanto as booked');
    expect(text(/Someone else changed this booking/)).toBeGreaterThan(0);
    // The cache took the other person's version: nothing was written over it.
    expect(cached()!.find((b) => b.id === 'b-dinner')).toMatchObject({
      status: 'PLANNED',
      version: 1,
    });
  });

  it('closes a menu when another section is chosen', async () => {
    await open();
    await press('Booking actions for Dinner at Belcanto');
    expect(screen.queryByTestId('menu-modal')).toBeTruthy();
    await openSection('Overview');
    await flush();
    expect(screen.queryByTestId('menu-modal')).toBeNull();
  });
});

const flushMenu = async () => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
  await flush();
};

describe('a linked expense that was deleted', () => {
  beforeEach(() => {
    server.state.bookings[0].expenseId = 'exp-1';
    server.state.bookings[1].expenseId = 'exp-1';
  });

  it('shows a clear notice on each booking, keeps both, and unlinks only the one asked', async () => {
    await open();
    server.deleteExpense('exp-1');
    await press('Refresh bookings');
    expect(text('The linked expense was deleted.')).toBe(2);
    expect(text('Expense: Hotel deposit')).toBe(0);
    await press('Unlink the deleted expense from Hotel Alfama');
    expect(updateMock).toHaveBeenCalledWith(
      't1',
      'b-hotel',
      { version: 0, expenseId: null },
      'user-1',
    );
    expect(text('The linked expense was deleted.')).toBe(1);
  });

  it('is shown in the dialog, and Unlink then Save sends an explicit null', async () => {
    server.deleteExpense('exp-1');
    await open('/trips/t1/bookings/b-hotel');
    expect(dialog().getByText(/The linked expense was deleted/)).toBeTruthy();
    await inDialog('Unlink expense');
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledWith(
      't1',
      'b-hotel',
      { version: 0, expenseId: null },
      'user-1',
    );
    noDialog();
  });

  it('follows a deletion that happens while the dialog is open, without a new version', async () => {
    await open('/trips/t1/bookings/b-hotel');
    expect(dialog().queryByText(/The linked expense was deleted/)).toBeNull();
    server.deleteExpense('exp-1');
    await act(async () => {
      await client.invalidateQueries({ queryKey: bookingKeys.trip('user-1', 't1') });
    });
    await flush();
    expect(dialog().getByText(/The linked expense was deleted/)).toBeTruthy();
  });
});

describe('a linked activity that was deleted', () => {
  it('is unlinked by the server, and shows so after a read', async () => {
    server.state.bookings[0].activityId = 'act-1';
    await open();
    expect(screen.getByText('Activity: Fado night')).toBeTruthy();
    server.deleteActivity('act-1');
    await press('Refresh bookings');
    expect(text('Activity: Fado night')).toBe(0);
  });

  it('refuses a stale edit with a 409 that keeps what was typed and does not link again', async () => {
    server.state.bookings[0].activityId = 'act-1';
    await open('/trips/t1/bookings/b-flight');
    await type('Provider (optional)', 'Typed provider');
    server.deleteActivity('act-1');
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Provider (optional)').props.value).toBe('Typed provider');
    expect(dialog().getByText(/Someone else changed this booking\. What you had/)).toBeTruthy();
    expect(dialog().getByText('No activity linked')).toBeTruthy();
  });
});

describe('creating a booking', () => {
  it('adapts the fields to the category', async () => {
    await openNew();
    expect(dialog().getByLabelText('Origin')).toBeTruthy();
    expect(dialog().getByLabelText('Departure date')).toBeTruthy();
    expect(radio('Flight').props.accessibilityState.checked).toBe(true);
    await choose('Accommodation');
    expect(dialog().queryByLabelText('Origin')).toBeNull();
    expect(dialog().getByLabelText('Check-in date')).toBeTruthy();
    expect(dialog().getByLabelText('Check-out time zone')).toBeTruthy();
    await choose('Car rental');
    expect(dialog().getByLabelText('Pick-up location')).toBeTruthy();
    expect(dialog().getByLabelText('Return location')).toBeTruthy();
    await choose('Restaurant');
    expect(dialog().queryByLabelText('Pick-up location')).toBeNull();
    expect(dialog().getByLabelText('Start date')).toBeTruthy();
  });

  it('says that the details are shared with the trip', async () => {
    await openNew();
    expect(dialog().getByText(/shared with everyone on this trip/)).toBeTruthy();
  });

  it('sends only what was filled in, trimmed, and shows the new booking', async () => {
    await openNew();
    await choose('Restaurant');
    await type('Title', '  Lunch  ');
    await type('Start date', '2027-03-20');
    await type('Start time', '1230');
    await inDialog('Create booking');
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][1]).toEqual({
      category: 'RESTAURANT',
      title: 'Lunch',
      status: 'PLANNED',
      startDate: '2027-03-20',
      startTime: '12:30',
    });
    noDialog();
    expect(screen.getByLabelText(/^Restaurant: Lunch, Planned$/)).toBeTruthy();
  });

  it('creates a date-only booking and a flight with an eastbound-to-westbound arrival', async () => {
    await openNew();
    await type('Title', 'Tokyo to New York');
    await type('Origin', 'NRT');
    await type('Destination', 'JFK');
    await type('Departure date', '2027-05-01');
    await type('Departure time', '17:00');
    await type('Departure time zone', 'Asia/Tokyo');
    await type('Arrival date', '2027-05-01');
    await type('Arrival time', '16:00');
    await type('Arrival time zone', 'America/New_York');
    await inDialog('Create booking');
    expect(createMock).toHaveBeenCalledTimes(1);
    noDialog();
    // 17:00 in Tokyo is 08:00 UTC; 16:00 in New York is 21:00 UTC: the server says 13 h.
    expect(text('13 h')).toBeGreaterThan(0);
    expect(screen.getByLabelText(/^Flight: Tokyo to New York, Planned$/)).toBeTruthy();
  });

  it('never sends a route for a category without one', async () => {
    await openNew();
    await choose('Activity');
    await type('Title', 'Walking tour');
    await inDialog('Create booking');
    expect(createMock.mock.calls[0][1]).not.toHaveProperty('origin');
    expect(createMock.mock.calls[0][1]).not.toHaveProperty('destination');
  });

  it('sends nothing for what cannot be valid, and says why on the field', async () => {
    await openNew();
    await inDialog('Create booking');
    expect(dialog().getByText('Enter a title.')).toBeTruthy();
    await type('Title', 'T');
    await type('Departure time', '09:00');
    await type('Link (optional)', 'http://example.com');
    await type('Arrival date', '2027-03-12');
    await type('Departure date', '2027-03-12');
    await type('Departure time zone', '+02:00');
    await type('Arrival time zone', 'Europe/Lisbon');
    await inDialog('Create booking');
    expect(dialog().getByText(/Use a full https/)).toBeTruthy();
    expect(dialog().getAllByText(/IANA zone/).length).toBeGreaterThan(0);
    expect(dialog().getByText('A time zone needs a time.')).toBeTruthy();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('needs a start before an end, and a date before a time', async () => {
    await openNew();
    await type('Title', 'T');
    await type('Arrival date', '2027-03-12');
    await type('Departure time', '09:00');
    await inDialog('Create booking');
    expect(dialog().getByText('An end needs a start date.')).toBeTruthy();
    expect(dialog().getByText('A time needs a date.')).toBeTruthy();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('says before sending that a time does not exist or happens twice in its zone', async () => {
    await openNew();
    await type('Title', 'Gap');
    await type('Departure date', '2027-03-28');
    await type('Departure time', '01:30');
    await type('Departure time zone', 'Europe/Lisbon');
    expect(dialog().getByText(/does not exist in this time zone/)).toBeTruthy();
    await type('Departure date', '2027-10-31');
    expect(dialog().getByText(/happens twice in this time zone/)).toBeTruthy();
    await inDialog('Create booking');
    expect(createMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Departure time').props.value).toBe('01:30');
  });

  it('shows the server field errors for a time it refuses', async () => {
    createMock.mockRejectedValueOnce(
      new ApiError('http', 422, 'x', {
        fieldErrors: [{ field: 'startTime', code: 'nonexistent_local_time', message: 'x' }],
      }),
    );
    await openNew();
    await type('Title', 'Gap');
    await type('Departure date', '2027-06-01');
    await type('Departure time', '09:00');
    await inDialog('Create booking');
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(dialog().getByText(/does not exist in this time zone/)).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('Gap');
  });

  it('puts a refusal for a field that is not shown in a message, and never echoes a value', async () => {
    createMock.mockRejectedValueOnce(
      new ApiError('http', 422, 'x', {
        fieldErrors: [{ field: 'surprise', code: 'odd', message: 'echo-of-a-value' }],
      }),
    );
    await openNew();
    await type('Title', 'T');
    await inDialog('Create booking');
    expect(dialog().getByText(/The booking: This was not accepted/)).toBeTruthy();
    expect(text(/echo-of-a-value/)).toBe(0);
  });

  it('says clearly when the trip is full', async () => {
    createMock.mockRejectedValueOnce(http(409, 'booking_limit_reached'));
    await openNew();
    await type('Title', 'T');
    await inDialog('Create booking');
    expect(dialog().getByText('This trip has reached its limit of 200 bookings.')).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('T');
  });

  it('cannot create when 200 are already there', async () => {
    server.state.bookings = Array.from({ length: 200 }, (_, i) => booking(`n${i}`, `B${i}`));
    await open();
    expect(screen.getByText('This trip has reached its limit of 200 bookings.')).toBeTruthy();
    await visit('/trips/t1/bookings/new');
    await type('Title', 'T');
    await inDialog('Create booking');
    expect(createMock).not.toHaveBeenCalled();
  });

  it('after no answer keeps the form, never resends, and needs a deliberate second press', async () => {
    createMock.mockRejectedValueOnce(net());
    await openNew();
    await type('Title', 'Lost');
    await inDialog('Create booking');
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(dialog().getByText(CREATE_UNCERTAIN)).toBeTruthy();
    expect(listMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    expect(createMock).toHaveBeenCalledTimes(1);
    await inDialog('Create anyway');
    expect(createMock).toHaveBeenCalledTimes(2);
    noDialog();
  });

  it('cannot be closed while it is being created, and asks before throwing typed text away', async () => {
    const gate = deferred<api.BookingDto>();
    createMock.mockImplementationOnce(() => gate.promise);
    await openNew();
    await type('Title', 'Slow');
    await inDialog('Create booking');
    await fireEvent.press(dialog().getByRole('button', { name: 'Cancel' }));
    await flush();
    expect(dialog().getByText('New booking')).toBeTruthy();
    await act(async () => {
      gate.resolve(server.create('user-1', { category: 'FLIGHT', title: 'Slow' }));
    });
    await flush();
    noDialog();

    await press('New booking');
    await type('Title', 'Typed');
    await inDialog('Cancel');
    expect(screen.getByText('Discard this booking?')).toBeTruthy();
    await confirm('Keep editing');
    expect(screen.getByLabelText('Title').props.value).toBe('Typed');
  });

  it('closes without asking when nothing was typed', async () => {
    await openNew();
    await inDialog('Cancel');
    noDialog();
  });

  it('links an activity and an expense by title and sends their ids, with no amount anywhere', async () => {
    await openNew();
    await type('Title', 'Linked');
    await inDialog('Link an activity');
    await choose('Tram 28');
    expect(dialog().getByText('Tram 28')).toBeTruthy();
    await inDialog('Link an expense');
    expect(dialog().getByRole('radio', { name: 'Taxi' })).toBeTruthy();
    expect(text(/1\.?250|12[.,]50|EUR/)).toBe(0);
    await choose('Hotel deposit');
    await inDialog('Create booking');
    expect(createMock.mock.calls[0][1]).toMatchObject({ activityId: 'act-2', expenseId: 'exp-1' });
    // Only titles were kept from the expenses.
    const options = client.getQueryData(bookingKeys.expenseOptions('user-1', 't1'));
    expect(options).toEqual([
      { id: 'exp-1', title: 'Hotel deposit' },
      { id: 'exp-2', title: 'Taxi' },
    ]);
  });

  it('can be unlinked again before saving', async () => {
    await openNew();
    await type('Title', 'Linked');
    await inDialog('Link an activity');
    await choose('Tram 28');
    await inDialog('Unlink activity');
    await inDialog('Create booking');
    expect(createMock.mock.calls[0][1]).not.toHaveProperty('activityId');
  });

  it('does not ask for the lists until a picker is opened', async () => {
    await openNew();
    expect(listActivities).not.toHaveBeenCalled();
    expect(getExpenses).not.toHaveBeenCalled();
  });
});

describe('editing a booking', () => {
  const edit = (id = 'b-flight') => open(`/trips/t1/bookings/${id}`);

  it('opens filled in, by address too', async () => {
    await edit();
    expect(screen.getByLabelText('Title').props.value).toBe('Flight to Lisbon');
    expect(screen.getByLabelText('Origin').props.value).toBe('JFK');
    expect(screen.getByLabelText('Departure time zone').props.value).toBe('America/New_York');
    expect(radio('Booked').props.accessibilityState.checked).toBe(true);
    expect(screen.getByLabelText('Confirmation reference (optional)').props.value).toBe(SECRET.ref);
  });

  it('closes on Save without changes, sending nothing, and says so calmly', async () => {
    await edit();
    await inDialog('Save');
    expect(updateMock).not.toHaveBeenCalled();
    noDialog();
    expect(screen.getByText('No changes')).toBeTruthy();
  });

  it('sends only what changed, with the version, and clears with a null', async () => {
    await edit();
    await type('Title', 'Flight home');
    await type('Provider (optional)', '   ');
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledWith(
      't1',
      'b-flight',
      { version: 0, title: 'Flight home', provider: null },
      'user-1',
    );
    noDialog();
    expect(screen.getByLabelText(/^Flight: Flight home, Booked$/)).toBeTruthy();
  });

  it('changes the status in the dialog', async () => {
    await edit('b-dinner');
    await choose('Cancelled');
    await inDialog('Save');
    expect(updateMock.mock.calls[0][2]).toEqual({ version: 0, status: 'CANCELLED' });
  });

  it('copies the reference', async () => {
    await edit();
    await inDialog('Copy confirmation reference');
    expect(copyText).toHaveBeenCalledWith(SECRET.ref);
  });

  it('keeps the route visible with a warning when the category changes, blocks saving, and clears on request', async () => {
    await edit();
    await choose('Accommodation');
    expect(dialog().getByText(/Accommodation has no origin or destination/)).toBeTruthy();
    expect(dialog().getByLabelText('Origin')).toBeTruthy();
    expect(screen.getByLabelText('Origin').props.value).toBe('JFK');
    await inDialog('Save');
    expect(updateMock).not.toHaveBeenCalled();
    expect(dialog().getAllByText(/Clear it to save/).length).toBe(2);
    await inDialog('Clear origin and destination');
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledWith(
      't1',
      'b-flight',
      { version: 0, category: 'ACCOMMODATION', origin: null, destination: null },
      'user-1',
    );
  });

  it('never drops the route silently: changing back restores the same fields', async () => {
    await edit();
    await choose('Restaurant');
    await choose('Flight');
    expect(screen.getByLabelText('Origin').props.value).toBe('JFK');
    expect(dialog().queryByText(/has no origin or destination/)).toBeNull();
    await inDialog('Save');
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('takes the other persons changes for fields left alone and keeps what was typed (409)', async () => {
    await edit();
    await type('Title', 'My title');
    server.touch('b-flight', { title: 'Their title', provider: 'Their provider' });
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Title').props.value).toBe('My title');
    expect(screen.getByLabelText('Provider (optional)').props.value).toBe('Their provider');
    expect(dialog().getByText(/Someone else changed this booking\. What you had/)).toBeTruthy();
    // Nothing is saved until it is asked for again, and then on the new version.
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledTimes(2);
    expect(updateMock.mock.calls[1][2]).toEqual({ version: 1, title: 'My title' });
    noDialog();
  });

  it('offers a change by someone else that arrives while open, and takes it when asked', async () => {
    await edit();
    server.touch('b-flight', { provider: 'Newer' });
    await act(async () => {
      await client.invalidateQueries({ queryKey: bookingKeys.trip('user-1', 't1') });
    });
    await flush();
    expect(screen.getByLabelText('Provider (optional)').props.value).not.toBe('Newer');
    expect(dialog().getByText('Someone else changed this booking.')).toBeTruthy();
    await inDialog('Show changes');
    expect(screen.getByLabelText('Provider (optional)').props.value).toBe('Newer');
    expect(dialog().queryByText('Someone else changed this booking.')).toBeNull();
  });

  it('saves against the version it was opened with until the newer one is taken', async () => {
    await edit();
    await type('Title', 'Mine');
    server.touch('b-flight', { provider: 'Newer' });
    await act(async () => {
      await client.invalidateQueries({ queryKey: bookingKeys.trip('user-1', 't1') });
    });
    await flush();
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][2]).toEqual({ title: 'Mine', version: 0 });
    // The refusal takes theirs, keeps what was typed and sends nothing by itself.
    expect(screen.getByLabelText('Title').props.value).toBe('Mine');
    expect(screen.getByLabelText('Provider (optional)').props.value).toBe('Newer');
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('leaves the dialog and drops the booking when it was deleted meanwhile (404)', async () => {
    await edit('b-dinner');
    await type('Title', 'Edited');
    server.state.bookings = server.state.bookings.filter((b) => b.id !== 'b-dinner');
    await inDialog('Save');
    noDialog();
    expect(screen.getByText('That booking was deleted by someone else.')).toBeTruthy();
    expect(cached()!.some((b) => b.id === 'b-dinner')).toBe(false);
    expect(text('Dinner at Belcanto')).toBe(0);
  });

  it('says when the booking is not there, by address', async () => {
    await edit('nope');
    expect(screen.getByText('Booking not found')).toBeTruthy();
  });

  it('treats a lost answer as saved only when the read shows what was asked', async () => {
    await edit('b-dinner');
    await type('Title', 'Renamed');
    updateMock.mockImplementationOnce(async (_t, id, input, user) => {
      server.update(user, id, input);
      throw net();
    });
    await inDialog('Save');
    noDialog();

    await press('Booking actions for Renamed');
    await fireEvent(screen.getByTestId('menu-modal'), 'requestClose');
    await flushMenu();
    await visit('/trips/t1/bookings/b-hotel');
    await type('Title', 'Hotel renamed');
    updateMock.mockRejectedValueOnce(net());
    await inDialog('Save');
    expect(dialog().getByText(SAVE_UNCERTAIN)).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('Hotel renamed');
    expect(updateMock).toHaveBeenCalledTimes(2);
  });

  it('does not offer Delete in the dialog', async () => {
    await edit();
    expect(dialog().queryByRole('button', { name: /Delete/ })).toBeNull();
  });
});

describe('accounts and access', () => {
  it('keeps each account to its own cache and drops typed text on a switch', async () => {
    await open();
    expect(cached()).toHaveLength(5);
    await switchAccount('user-2');
    expect(client.getQueryData(bookingKeys.trip('user-1', 't1'))).toBeUndefined();
    await visit('/trips/t1/bookings/new');
    expect(screen.getByLabelText('Title').props.value).toBe('');
  });

  it('carries nothing typed to another account', async () => {
    await openNew();
    await type('Title', 'private');
    await switchAccount('user-2');
    await visit('/trips/t1/bookings/new');
    expect(screen.queryByDisplayValue('private')).toBeNull();
  });

  it('ignores an answer that arrives after the account changed', async () => {
    const gate = deferred<api.BookingDto>();
    createMock.mockImplementationOnce(() => gate.promise);
    await openNew();
    await type('Title', 'Late');
    await inDialog('Create booking');
    await switchAccount('user-2');
    await act(async () => {
      gate.resolve(server.create('user-1', { category: 'FLIGHT', title: 'Late' }));
    });
    await flush();
    expect(client.getQueryData(bookingKeys.trip('user-1', 't1'))).toBeUndefined();
    expect(cached()?.some((b) => b.title === 'Late') ?? false).toBe(false);
  });

  it('shows the trip as not found when access is revoked, and keeps nothing', async () => {
    await open();
    server.state.gone = true;
    mocked(getTrip).mockRejectedValue(http(404));
    await press('Refresh bookings');
    expect(screen.getByText('Trip not found')).toBeTruthy();
    expect(text('Hotel Alfama')).toBe(0);
  });

  it.each([
    [
      'creating',
      () => createMock,
      () => openNew().then(() => type('Title', 'X')),
      'Create booking',
    ],
    [
      'saving',
      () => updateMock,
      async () => {
        await open('/trips/t1/bookings/b-hotel');
        await type('Title', 'X');
      },
      'Save',
    ],
  ])('shows the trip as not found when %s finds it gone', async (_n, mock, prepare, label) => {
    await prepare();
    mock().mockRejectedValue(http(404));
    server.state.gone = true;
    mocked(getTrip).mockRejectedValue(http(404));
    await inDialog(label);
    expect(dialog().getByText('Trip not found')).toBeTruthy();
  });

  it('a non-member gets the trip as not found', async () => {
    await switchAccount('user-9');
    await open();
    expect(screen.getByText('Trip not found')).toBeTruthy();
  });
});

describe('privacy', () => {
  it('writes no sensitive value to the console in any flow, and keeps them out of query keys', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
    await open();
    updateMock.mockRejectedValueOnce(
      new ApiError('http', 422, 'Validation failed.', {
        code: 'validation_failed',
        fieldErrors: [{ field: 'url', code: 'invalid_url', message: 'x' }],
      }),
    );
    await visit('/trips/t1/bookings/b-flight');
    await type('Title', 'Changed');
    await inDialog('Save');
    server.touch('b-flight', { notes: `${SECRET.notes} edited` });
    await inDialog('Save');
    await inDialog('Cancel');
    await confirm('Discard changes');
    createMock.mockRejectedValueOnce(net());
    await press('New booking');
    await type('Title', 'T');
    await type('Confirmation reference (optional)', SECRET.ref);
    await type('Notes (optional)', SECRET.notes);
    await inDialog('Create booking');
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    for (const secret of [SECRET.ref, 'URLSECRET', 'gate code 4411']) {
      expect(logged).not.toContain(secret);
    }
    const keys = JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey),
    );
    for (const secret of [SECRET.ref, 'URLSECRET', 'gate code 4411', 'Flight']) {
      expect(keys).not.toContain(secret);
    }
  });

  it('puts only ids in the addresses of the dialogs', async () => {
    await open();
    await menuAction('Booking actions for Flight to Lisbon', 'Edit Flight to Lisbon');
    expect(screen).toHavePathname('/trips/t1/bookings/b-flight');
    expect(dialog().getByText('Edit booking')).toBeTruthy();
  });
});

describe('the money', () => {
  it('is not touched by anything bookings do', async () => {
    await open();
    await menuAction('Booking actions for Dinner at Belcanto', 'Mark Dinner at Belcanto as booked');
    await menuAction('Booking actions for Museum pass', 'Delete Museum pass');
    await confirm('Delete booking');
    await visit('/trips/t1/bookings/new');
    await type('Title', 'T');
    await inDialog('Create booking');
    expect(getFinance).not.toHaveBeenCalled();
    expect(getSettlements).not.toHaveBeenCalled();
    expect(client.getQueryCache().findAll({ queryKey: ['finance'] })).toHaveLength(0);
    expect(updateMock).toHaveBeenCalledTimes(1);
  });
});

const askedFor = (user: string) => listMock.mock.calls.some((call) => call[2] === user);

describe('an answer that arrives late, after the account changed', () => {
  it('a create changes nothing for the new account and says nothing', async () => {
    const gate = deferred<api.BookingDto>();
    createMock.mockImplementationOnce(() => gate.promise);
    await openNew();
    await type('Title', 'Late');
    await inDialog('Create booking');
    await switchAccount('user-2');
    await visit(SECTION);
    await act(async () => {
      gate.resolve({ ...server.list('user-1')[0], id: 'late-1', title: 'Late' });
    });
    await flush();
    expect(text('Booking created')).toBe(0);
    expect(text('Late')).toBe(0);
    expect(client.getQueryData(bookingKeys.trip('user-1', 't1'))).toBeUndefined();
    expect(cached()?.some((b) => b.id === 'late-1') ?? false).toBe(false);
    expect(askedFor('user-2')).toBe(true);
    expect(text('Hotel Alfama')).toBeGreaterThan(0);
    await visit('/trips/t1/bookings/new');
    expect(screen.getByLabelText('Title').props.value).toBe('');
  });

  it('an update changes nothing for the new account and says nothing', async () => {
    const gate = deferred<api.BookingDto>();
    updateMock.mockImplementationOnce(() => gate.promise);
    await open('/trips/t1/bookings/b-hotel');
    await type('Title', 'Renamed late');
    await inDialog('Save');
    await switchAccount('user-2');
    await visit(SECTION);
    await act(async () => {
      gate.resolve({ ...server.list('user-1')[1], title: 'Renamed late', version: 1 });
    });
    await flush();
    expect(text('Booking updated')).toBe(0);
    expect(text('Renamed late')).toBe(0);
    expect(text('Hotel Alfama')).toBeGreaterThan(0);
    expect(client.getQueryData(bookingKeys.trip('user-1', 't1'))).toBeUndefined();
    expect(askedFor('user-2')).toBe(true);
  });

  it('a delete keeps the booking for the new account and says nothing', async () => {
    const gate = deferred<void>();
    deleteMock.mockImplementationOnce(() => gate.promise);
    await open();
    await menuAction('Booking actions for Museum pass', 'Delete Museum pass');
    await confirm('Delete booking');
    await switchAccount('user-2');
    await visit(SECTION);
    await act(async () => {
      gate.resolve();
    });
    await flush();
    expect(text('Booking deleted')).toBe(0);
    expect(text('Museum pass')).toBeGreaterThan(0);
    expect(client.getQueryData(bookingKeys.trip('user-1', 't1'))).toBeUndefined();
    expect(askedFor('user-2')).toBe(true);
  });

  it('a read that began before a write and ends after it does not bring the old state back', async () => {
    await open();
    const old = server.list('user-1');
    const gate = deferred<api.BookingDto[]>();
    listMock.mockImplementationOnce(() => gate.promise);
    await press('Refresh bookings');
    await menuAction('Booking actions for Dinner at Belcanto', 'Mark Dinner at Belcanto as booked');
    expect(cached()?.find((b) => b.id === 'b-dinner')?.status).toBe('BOOKED');
    await act(async () => {
      gate.resolve(old);
    });
    await flush();
    expect(cached()?.find((b) => b.id === 'b-dinner')?.status).toBe('BOOKED');
    expect(screen.getByLabelText(/^Restaurant: Dinner at Belcanto, Booked$/)).toBeTruthy();
  });
});

describe('the money, for real', () => {
  const FINANCE = ['finance', 'user-1', 'trip', 't1'] as const;
  const EXPENSES = ['expenses', 'user-1', 'trip', 't1'] as const;

  it('is neither refetched nor marked by creating, editing or deleting bookings', async () => {
    client.setQueryData(FINANCE, { balances: [{ amountMinor: 987654 }] });
    client.setQueryData(EXPENSES, [
      { id: 'exp-1', description: 'Hotel deposit', amountMinor: 987654 },
    ]);
    const before = [FINANCE, EXPENSES].map((key) => ({
      key,
      updatedAt: client.getQueryState(key)?.dataUpdatedAt,
      data: client.getQueryData(key),
    }));
    await openNew();
    await type('Title', 'Linked to money');
    await inDialog('Link an expense');
    await choose('Hotel deposit');
    await inDialog('Create booking');
    await menuAction('Booking actions for Dinner at Belcanto', 'Mark Dinner at Belcanto as booked');
    await menuAction('Booking actions for Museum pass', 'Delete Museum pass');
    await confirm('Delete booking');
    for (const { key, updatedAt, data } of before) {
      const state = client.getQueryState(key);
      expect(state?.isInvalidated).toBe(false);
      expect(state?.dataUpdatedAt).toBe(updatedAt);
      expect(client.getQueryData(key)).toBe(data);
    }
    expect(getFinance).not.toHaveBeenCalled();
    expect(getSettlements).not.toHaveBeenCalled();
  });

  it('never lets an amount reach a booking cache entry, or what a write is given', async () => {
    await openNew();
    await type('Title', 'Linked to money');
    await inDialog('Link an expense');
    await choose('Taxi');
    await inDialog('Create booking');
    await visit('/trips/t1/bookings/b-flight');
    await type('Provider (optional)', 'Other');
    await inDialog('Save');
    const entries = client
      .getQueryCache()
      .findAll()
      .filter((q) => q.queryKey[0] === 'bookings' || q.queryKey[0] === 'booking-expenses');
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(JSON.stringify(entry.state.data)).not.toMatch(/amount|1250|EUR|currency/);
    }
    const sent = JSON.stringify([...createMock.mock.calls, ...updateMock.mock.calls]);
    expect(sent).not.toMatch(/amount|1250|EUR|currency/);
  });
});

describe('a link the server no longer accepts', () => {
  it.each([
    ['activityId', 'activity_not_found', /That activity is no longer on this trip/],
    ['expenseId', 'expense_not_found', /That expense is no longer on this trip/],
    ['expenseId', 'expense_deleted', /That expense was deleted/],
  ])('says so on the %s field for %s, and reads both lists again', async (field, code, message) => {
    await openNew();
    await type('Title', 'Linked');
    await inDialog('Link an activity');
    await choose('Tram 28');
    await inDialog('Link an expense');
    await choose('Taxi');
    const activityReads = mocked(listActivities).mock.calls.length;
    const expenseReads = mocked(getExpenses).mock.calls.length;
    createMock.mockRejectedValueOnce(
      new ApiError('http', 422, 'x', {
        code: 'validation_failed',
        fieldErrors: [{ field, code, message: 'x' }],
      }),
    );
    await inDialog('Create booking');
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(dialog().getByText(message)).toBeTruthy();
    expect(dialog().getAllByRole('alert' as never).length).toBeGreaterThan(0);
    expect(mocked(listActivities).mock.calls.length).toBeGreaterThan(activityReads);
    expect(mocked(getExpenses).mock.calls.length).toBeGreaterThan(expenseReads);
    expect(screen.getByLabelText('Title').props.value).toBe('Linked');
  });

  it('stops offering the removed record, and lets the person choose another', async () => {
    await openNew();
    await type('Title', 'Linked');
    await inDialog('Link an expense');
    await choose('Taxi');
    server.deleteExpense('exp-2');
    await inDialog('Create booking');
    expect(dialog().getByText(/That expense was deleted/)).toBeTruthy();
    await inDialog(/Change the linked expense/);
    expect(dialog().queryByRole('radio', { name: 'Taxi' })).toBeNull();
    await choose('Hotel deposit');
    await inDialog('Create booking');
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(createMock.mock.calls[1][1]).toMatchObject({ expenseId: 'exp-1' });
    noDialog();
  });

  it('says it for an activity removed meanwhile, with the removed one no longer offered', async () => {
    await openNew();
    await type('Title', 'Linked');
    await inDialog('Link an activity');
    await choose('Tram 28');
    server.state.activities = server.state.activities.filter((a) => a.id !== 'act-2');
    await inDialog('Create booking');
    expect(dialog().getByText(/That activity is no longer on this trip/)).toBeTruthy();
    await inDialog(/Change the linked activity/);
    expect(dialog().queryByRole('radio', { name: 'Tram 28' })).toBeNull();
    expect(dialog().getByRole('radio', { name: 'Fado night' })).toBeTruthy();
  });
});

describe('a create that may or may not have happened', () => {
  const lost = async (error: unknown, persisted: boolean) => {
    createMock.mockImplementationOnce(async (_t, input, user) => {
      if (persisted) server.create(user, input);
      throw error;
    });
    await openNew();
    await type('Title', 'Lost');
    const reads = listMock.mock.calls.length;
    await inDialog('Create booking');
    return reads;
  };

  it('reads once more, exactly, and never sends it again by itself', async () => {
    const reads = await lost(net(), false);
    expect(listMock.mock.calls.length).toBe(reads + 1);
    expect(createMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(120_000);
    });
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(listMock.mock.calls.length).toBe(reads + 1);
    expect(dialog().getByText(CREATE_UNCERTAIN)).toBeTruthy();
    expect(dialog().getByRole('button', { name: 'Create anyway' })).toBeTruthy();
  });

  it('does not leave the old list looking current when the read after it fails too', async () => {
    await openNew();
    await type('Title', 'Lost');
    createMock.mockImplementationOnce(async (_t, input, user) => {
      server.create(user, input);
      throw net();
    });
    listMock.mockRejectedValueOnce(net());
    await inDialog('Create booking');
    expect(dialog().getByText(CREATE_UNCERTAIN)).toBeTruthy();
    // Read again at once, well within the 30 seconds the old answer would count as fresh.
    expect(cached()?.filter((b) => b.title === 'Lost')).toHaveLength(1);
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('stays unconfirmed when the read shows a booking like it: warns, and sends nothing', async () => {
    await lost(net(), true);
    expect(dialog().getByText(CREATE_UNCERTAIN)).toBeTruthy();
    expect(dialog().getByRole('button', { name: 'Create anyway' })).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('Lost');
    expect(createMock).toHaveBeenCalledTimes(1);
    // The list behind has what the server has.
    expect(cached()?.filter((b) => b.title === 'Lost')).toHaveLength(1);
    expect(text('Booking created')).toBe(0);
  });

  it('does not take an identical booking of another member for its own', async () => {
    createMock.mockImplementationOnce(async (_t, input) => {
      server.create('user-2', input);
      throw net();
    });
    await openNew();
    await type('Title', 'Lost');
    await inDialog('Create booking');
    expect(dialog().getByText(CREATE_UNCERTAIN)).toBeTruthy();
    expect(text('Booking created')).toBe(0);
  });

  it('keeps saying so when the second attempt is refused', async () => {
    await lost(net(), false);
    createMock.mockRejectedValueOnce(http(409, 'booking_limit_reached'));
    await inDialog('Create anyway');
    expect(dialog().getByText('This trip has reached its limit of 200 bookings.')).toBeTruthy();
    expect(dialog().getByText(CREATE_UNCERTAIN)).toBeTruthy();
    expect(dialog().getByRole('button', { name: 'Create anyway' })).toBeTruthy();
  });

  it.each([
    ['a timeout', new ApiError('timeout', 0, 'x')],
    ['an unreadable 201', new ApiError('invalid_response', 201, 'x')],
    ['a 503', new ApiError('http', 503, 'x')],
  ])('after %s that did not persist it keeps the form and asks first', async (_n, error) => {
    const reads = await lost(error, false);
    expect(listMock.mock.calls.length).toBe(reads + 1);
    expect(dialog().getByText(CREATE_UNCERTAIN)).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('Lost');
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('after an unreadable 201 that did persist it is still not called confirmed', async () => {
    await lost(new ApiError('invalid_response', 201, 'x'), true);
    expect(dialog().getByText(CREATE_UNCERTAIN)).toBeTruthy();
    expect(server.state.bookings.filter((b) => b.title === 'Lost')).toHaveLength(1);
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('is not taken as created because another booking has the same title', async () => {
    server.state.bookings.push(booking('same', 'Lost', { category: 'FLIGHT' }));
    await lost(net(), false);
    expect(dialog().getByText(CREATE_UNCERTAIN)).toBeTruthy();
  });
});

describe('a delete that got no answer', () => {
  it('says it could not confirm, keeps the booking, and never sends it again', async () => {
    deleteMock.mockRejectedValueOnce(net());
    await open();
    await menuAction('Booking actions for Museum pass', 'Delete Museum pass');
    await confirm('Delete booking');
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(text(DELETE_UNCERTAIN)).toBeGreaterThan(0);
    expect(text('Museum pass')).toBeGreaterThan(0);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(120_000);
    });
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('is quiet when the read shows it went through', async () => {
    deleteMock.mockImplementationOnce(async (_t, id, user) => {
      server.remove(user, id);
      throw net();
    });
    await open();
    await menuAction('Booking actions for Museum pass', 'Delete Museum pass');
    await confirm('Delete booking');
    expect(text(DELETE_UNCERTAIN)).toBe(0);
    expect(text('Museum pass')).toBe(0);
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });
});

describe('a conflict that carries no usable booking', () => {
  it.each([
    ['none', undefined],
    ['a malformed one', { id: 'b-hotel', title: 42, version: 'x' }],
    ['another kind of value', 'nonsense'],
  ])('with %s the cache is not changed by it, and it is read again', async (_n, current) => {
    await open('/trips/t1/bookings/b-hotel');
    await type('Title', 'Mine');
    const reads = listMock.mock.calls.length;
    updateMock.mockRejectedValueOnce(
      new ApiError('http', 409, 'x', { code: 'booking_changed', current: current as never }),
    );
    await inDialog('Save');
    expect(dialog().getByText(/Someone else changed this booking/)).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('Mine');
    expect(listMock.mock.calls.length).toBe(reads + 1);
    expect(cached()).toHaveLength(5);
    expect(cached()?.find((b) => b.id === 'b-hotel')).toMatchObject({
      title: 'Hotel Alfama',
      version: 0,
    });
    expect(cached()?.every((b) => typeof b.title === 'string')).toBe(true);
  });
});

describe('after a refused change that was based on an old state', () => {
  it('does not link again: pressing Save once more sends no activity', async () => {
    server.state.bookings[0].activityId = 'act-1';
    await open('/trips/t1/bookings/b-flight');
    await type('Provider (optional)', 'Typed provider');
    server.deleteActivity('act-1');
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][2]).not.toHaveProperty('activityId');
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledTimes(2);
    expect(updateMock.mock.calls[1][2]).not.toHaveProperty('activityId');
    expect(updateMock.mock.calls[1][2]).toMatchObject({ provider: 'Typed provider', version: 1 });
    expect(server.state.bookings[0].activityId).toBeNull();
  });
});

describe('a category changed on a form with route values', () => {
  it('on a new flight blocks Create until the route is cleared, then sends none', async () => {
    await openNew();
    await type('Title', 'Trip');
    await type('Origin', 'JFK');
    await type('Destination', 'LIS');
    await choose('Restaurant');
    await inDialog('Create booking');
    expect(createMock).not.toHaveBeenCalled();
    expect(dialog().getAllByText(/Restaurant has no origin or destination/).length).toBeGreaterThan(
      0,
    );
    expect(dialog().getAllByText(/Clear it to save/).length).toBe(2);
    expect(screen.getByLabelText('Origin').props.value).toBe('JFK');
    await inDialog('Clear origin and destination');
    await inDialog('Create booking');
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][1]).toMatchObject({ category: 'RESTAURANT', title: 'Trip' });
    expect(createMock.mock.calls[0][1]).not.toHaveProperty('origin');
    expect(createMock.mock.calls[0][1]).not.toHaveProperty('destination');
  });
});

describe('the stay', () => {
  it('says nights between the check-in and check-out dates, not a duration', async () => {
    await open();
    const card = screen.getByLabelText(/^Accommodation: Hotel Alfama/);
    expect(
      within(card).getByLabelText('3 nights between the check-in and check-out dates'),
    ).toBeTruthy();
    expect(within(card).queryByText('Duration')).toBeNull();
  });
});

describe('the order after a create', () => {
  it('puts a new booking where the server would, not at the end', async () => {
    await openNew();
    await type('Title', 'Early');
    await type('Departure date', '2027-03-01');
    await inDialog('Create booking');
    expect(cached()?.[0].title).toBe('Early');
  });
});

describe('card actions that got no answer', () => {
  const unanswered = (persisted: boolean) =>
    updateMock.mockImplementationOnce(async (_t, id, input, user) => {
      if (persisted) server.update(user, id, input);
      throw net();
    });
  const mark = () =>
    menuAction('Booking actions for Dinner at Belcanto', 'Mark Dinner at Belcanto as booked');
  const unlinkable = async () => {
    server.state.bookings[1].expenseId = 'exp-1';
    server.deleteExpense('exp-1');
    await open();
  };

  it.each([
    [true, 0],
    [false, 1],
  ])('says nothing of a status change only when the read shows it (%s)', async (done, said) => {
    await open();
    unanswered(done);
    await mark();
    expect(Math.min(text(STATUS_UNCERTAIN), 1)).toBe(said);
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [true, 0],
    [false, 1],
  ])('says nothing of an unlink only when the read shows it (%s)', async (done, said) => {
    await unlinkable();
    unanswered(done);
    await press('Unlink the deleted expense from Hotel Alfama');
    expect(Math.min(text(UNLINK_UNCERTAIN), 1)).toBe(said);
    expect(updateMock).toHaveBeenCalledTimes(1);
  });
});

describe('one write at a time', () => {
  it('does not send a second create while the first is unanswered', async () => {
    const gate = deferred<void>();
    createMock.mockImplementationOnce(async (_t, input, user) => {
      await gate.promise;
      return server.create(user, input);
    });
    await openNew();
    await type('Title', 'Once');
    await inDialog('Create booking');
    await inDialog('Create booking');
    expect(createMock).toHaveBeenCalledTimes(1);
    await act(async () => gate.resolve());
    await flush();
    noDialog();
  });
});

describe('a booking deleted by someone else', () => {
  it('is said in the open dialog once a read shows it, and nothing is saved', async () => {
    await open('/trips/t1/bookings/b-hotel');
    server.state.bookings = server.state.bookings.filter((b) => b.id !== 'b-hotel');
    await act(async () => {
      await client.invalidateQueries({ queryKey: bookingKeys.trip('user-1', 't1') });
    });
    await flush();
    expect(
      dialog().getByText(
        'This booking was deleted, so these changes cannot be saved. Your text is still here to copy.',
      ),
    ).toBeTruthy();
    await inDialog('Save');
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('counts as deleted when deleting it finds it gone', async () => {
    await open();
    server.state.bookings = server.state.bookings.filter((b) => b.id !== 'b-pass');
    deleteMock.mockRejectedValueOnce(http(404, 'booking_not_found'));
    await menuAction('Booking actions for Museum pass', 'Delete Museum pass');
    await confirm('Delete booking');
    expect(text('Booking deleted')).toBeGreaterThan(0);
    expect(cached()?.some((b) => b.id === 'b-pass')).toBe(false);
  });
});

describe('narrow and wide screens', () => {
  const before = Dimensions.get('window');
  const width = (value: number) => Dimensions.set({ window: { ...before, width: value } });
  afterEach(() => width(before.width));

  /** Inside a view that scrolls sideways. */
  const sideways = (name: string) => {
    let node = screen.getByLabelText(name).parent;
    while (node && !node.props.horizontal) node = node.parent;
    return node !== null;
  };

  it.each([
    [390, true],
    [1280, false],
  ])('at %s the filters and the form take their shape', async (size, narrow) => {
    width(size);
    server.state.bookings[1].expenseId = 'exp-1';
    server.deleteExpense('exp-1');
    await open();
    // The filters never scroll sideways: two buttons, whatever the width.
    expect(sideways('Category: all categories')).toBe(false);
    expect(sideways('Status: any status')).toBe(false);
    expect(button('Unlink the deleted expense from Hotel Alfama')).toBeTruthy();
    await press('New booking');
    expect(dialog().getByText('Category')).toBeTruthy();
    expect(sideways('Category')).toBe(narrow);
    expect(dialog().getByRole('radio', { name: 'Cancelled' })).toBeTruthy();
  });
});

describe('the calendars and the order of the two ends', () => {
  // The suite's trip runs from 12 to 18 March 2099.
  const calendar = (field: string) => press(`Open calendar for ${field} date`);
  const day = (name: RegExp) => screen.getByRole('button', { name });
  const value = (label: string) => screen.getByLabelText(label).props.value;
  const outside = () => screen.queryAllByText(/is outside the trip/);

  it('opens an empty calendar at the trip, marks its days and fills nothing in', async () => {
    await openNew();
    await calendar('departure');
    expect(screen.getByText('March 2099')).toBeTruthy();
    expect(day(/12 March 2099, trip dates/)).toBeTruthy();
    expect(day(/18 March 2099, trip dates/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /19 March 2099, trip dates/ })).toBeNull();
    expect(screen.getByText('Trip dates: 12 Mar - 18 Mar 2099')).toBeTruthy();
    expect(value('Departure date')).toBe('');
  });

  it('offers the end from the start on, and two days earlier between two zoned times', async () => {
    await openNew();
    await type('Departure date', '2099-05-10');
    await calendar('arrival');
    expect(screen.getByText('May 2099')).toBeTruthy();
    expect(day(/ 9 May 2099, not available/).props.accessibilityState.disabled).toBe(true);
    expect(day(/10 May 2099/).props.accessibilityState.disabled).toBe(false);
    expect(screen.getByText(/Not before departure .* Add both times and time zones/)).toBeTruthy();
    await type('Departure time', '10:00');
    await type('Departure time zone', 'Asia/Tokyo');
    expect(day(/ 9 May 2099, not available/)).toBeTruthy();
    await type('Arrival time', '09:00');
    await type('Arrival time zone', 'Pacific/Honolulu');
    expect(day(/ 9 May 2099/).props.accessibilityState.disabled).toBe(false);
    expect(day(/ 7 May 2099, not available/)).toBeTruthy();
    expect(screen.queryByText(/Not before departure/)).toBeNull();
    expect(value('Arrival date')).toBe('');
  });

  it('has the header action once there are bookings', async () => {
    await open();
    expect(button('New booking')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add your first booking' })).toBeNull();
  });

  it('warns about a date outside the trip and saves it all the same', async () => {
    await openNew();
    await type('Title', 'Early flight');
    await type('Departure date', '2099-03-12');
    expect(outside()).toHaveLength(0);
    await type('Departure date', '2099-03-11');
    expect(outside()).toHaveLength(1);
    await inDialog('Create booking');
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('says nothing and opens at today while the trip is not known', async () => {
    mocked(getTrip).mockRejectedValue(new ApiError('http', 500, 'x'));
    // The trip's page cannot be shown then: the dialog is opened by its address.
    await open('/trips/t1/bookings/new');
    await type('Departure date', '2001-01-01');
    expect(outside()).toHaveLength(0);
    await type('Departure date', '');
    await calendar('departure');
    expect(screen.queryByText(/^Trip dates:/)).toBeNull();
    expect(screen.queryByText('March 2099')).toBeNull();
  });

  it('refuses an end before the start as soon as it is typed, and does not send it', async () => {
    await openNew();
    await type('Title', 'Stay');
    await choose('Accommodation');
    await type('Check-in date', '2099-03-14');
    await type('Check-out date', '2099-03-13');
    expect(dialog().getByText('The end cannot be before the start.')).toBeTruthy();
    await inDialog('Create booking');
    expect(createMock).not.toHaveBeenCalled();
    expect(value('Check-out date')).toBe('2099-03-13');
    await type('Check-in date', '2099-03-12');
    expect(dialog().queryByText('The end cannot be before the start.')).toBeNull();
  });

  it('saves other changes to a booking whose stored times the device would read differently', async () => {
    server.state.bookings = [
      booking('z', 'Stored', {
        startDate: '2027-03-28',
        startTime: '01:30',
        startTimeZone: 'Europe/Lisbon',
      }),
    ];
    await open('/trips/t1/bookings/z');
    expect(dialog().queryByText(/does not exist/)).toBeNull();
    await type('Title', 'Renamed');
    await inDialog('Save');
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][2]).toEqual({ version: 0, title: 'Renamed' });
  });
});
