import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StrictMode } from 'react';
import { router, useLocalSearchParams } from 'expo-router';

import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { ApiError } from '@/api/client';
import { listTrips, type TripDto } from '@/api/trips';

import { FeedbackProvider } from '@/components/feedback';

import { CREATED_NOTICE_WAIT_MS, MyTripsScreen } from './MyTripsScreen';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/api/trips', () => ({ listTrips: jest.fn() }));
// My Trips also shows the pending-invitations card; here the inbox is always empty (it has its own
// tests in features/invitations). A plain function, so `resetAllMocks` leaves it alone.
let mockInbox: unknown[] = [];
jest.mock('@/api/invitations', () => ({ listMyInvitations: async () => mockInbox }));
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, status: 'signedIn' }),
}));
const mockSetParams = jest.fn();
// A stand-in for screen focus: `useFocusEffect` runs its effect while focused, and its cleanup
// when focus is lost (not only on unmount), like the real one.
let mockFocused = true;
const mockFocusListeners = new Set<() => void>();
function setFocused(next: boolean) {
  mockFocused = next;
  mockFocusListeners.forEach((listener) => listener());
}
jest.mock('expo-router', () => {
  const react = jest.requireActual('react');
  return {
    router: { push: jest.fn() },
    // Trip cards are links to the details; navigation itself is covered by tripDetails tests.
    Link: ({ children }: { children: unknown }) => children,
    useLocalSearchParams: jest.fn(),
    useIsFocused: () => true,
    useNavigation: () => ({ setParams: mockSetParams }),
    useFocusEffect: (effect: () => void | (() => void)) => {
      const focused = react.useSyncExternalStore(
        (listener: () => void) => {
          mockFocusListeners.add(listener);
          return () => mockFocusListeners.delete(listener);
        },
        () => mockFocused,
      );
      react.useEffect(() => (focused ? effect() : undefined), [focused, effect]);
    },
  };
});

const listMock = listTrips as jest.Mock;

const dto = (id: string, name: string, city: string, country: string, start: string, end: string) =>
  ({
    id,
    name,
    destinationCity: city,
    destinationCountry: country,
    startDate: start,
    endDate: end,
    description: null,
    ownerId: 'user-1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }) satisfies TripDto;

const TRIPS = [
  dto('a', 'Spring in Lisbon', 'Lisbon', 'PT', '2027-03-12', '2027-03-18'),
  dto('b', 'Cherry blossoms', 'Kyoto', 'JP', '2027-04-02', '2027-04-14'),
  dto('c', 'Old souks', 'Marrakech', 'MA', '2026-05-20', '2026-05-27'),
];

let client = createQueryClient({ retryDelay: 0 });
const tree = (queryClient: QueryClient) => (
  <QueryClientProvider client={queryClient}>
    <FeedbackProvider>
      <MyTripsScreen />
    </FeedbackProvider>
  </QueryClientProvider>
);
async function renderScreen() {
  client = createQueryClient({ retryDelay: 0 });
  await render(tree(client));
  return client;
}

beforeEach(() => {
  jest.resetAllMocks();
  mockInbox = [];
  mockFocused = true;
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
  // Only the clock is faked, so timers and promises behave normally. "Today" is 15 June 2026.
  jest.useFakeTimers({
    now: new Date(2026, 5, 15, 12, 0, 0),
    doNotFake: [
      'nextTick',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'performance',
    ],
  });
});
afterEach(() => {
  clearQueryClient(client); // no garbage-collection timers left running
  jest.useRealTimers();
});

describe('My Trips', () => {
  it('shows a loading state first', async () => {
    listMock.mockReturnValue(new Promise(() => {}));
    await renderScreen();
    expect(screen.getByText('Loading your trips')).toBeTruthy();
    expect(screen.queryByText('No trips yet')).toBeNull();
  });

  it('shows a friendly empty state whose button opens the form', async () => {
    listMock.mockResolvedValue([]);
    await renderScreen();
    expect(await screen.findByText('No trips yet')).toBeTruthy();
    // No header button while there is nothing to list: one clear call to action.
    expect(screen.queryByRole('button', { name: 'New trip' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Create your first trip' }));
    expect(router.push).toHaveBeenCalledWith('/trips/new');
  });

  it('shows an error with a retry that loads the trips', async () => {
    listMock
      .mockRejectedValueOnce(new ApiError('http', 500, 'boom'))
      .mockResolvedValueOnce(TRIPS.slice(0, 1));
    await renderScreen();
    expect(await screen.findByText('Could not load your trips')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Spring in Lisbon')).toBeTruthy();
    expect(screen.queryByText('Could not load your trips')).toBeNull();
  });

  it('retries a lost connection by itself, at most twice, before showing the error', async () => {
    listMock.mockRejectedValue(new ApiError('network', 0, 'offline'));
    await renderScreen();
    expect(await screen.findByText('Could not load your trips')).toBeTruthy();
    expect(listMock).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 4xx', async () => {
    listMock.mockRejectedValue(new ApiError('http', 403, 'no'));
    await renderScreen();
    expect(await screen.findByText('Could not load your trips')).toBeTruthy();
    expect(listMock).toHaveBeenCalledTimes(1);
  });

  it('lists trips under Upcoming and Past trips from the dates, with name and destination', async () => {
    listMock.mockResolvedValue(TRIPS);
    await renderScreen();
    expect(await screen.findByText('Spring in Lisbon')).toBeTruthy();

    expect(screen.getByRole('header', { name: 'Upcoming' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Past trips' })).toBeTruthy();
    // Nothing is under way on 15 June 2026: that group is not drawn at all.
    expect(screen.queryByRole('header', { name: 'Active now' })).toBeNull();
    expect(screen.getByText('Lisbon, Portugal')).toBeTruthy();
    expect(screen.getByText('Kyoto, Japan')).toBeTruthy();
    expect(screen.getByText('Marrakech, Morocco')).toBeTruthy();
    // The dates with the length of the trip, as one line.
    expect(screen.getByText('12 Mar - 18 Mar 2027 · 7 days')).toBeTruthy();
    // The list carries no member count here: the card must not invent one.
    expect(screen.queryByText(/traveller/)).toBeNull();

    // A card is named by its summary, the state included when it is not the default; no chip says
    // it, since the section heading does.
    expect(
      screen.getByLabelText('Old souks. Marrakech, Morocco. 20 May - 27 May 2026, 8 days. Past.'),
    ).toBeTruthy();
    expect(
      screen.getByLabelText(
        'Spring in Lisbon. Lisbon, Portugal. 12 Mar - 18 Mar 2027, 7 days. Starts in 270 days.',
      ),
    ).toBeTruthy();
    expect(screen.getAllByText('Upcoming')).toHaveLength(1);
    expect(screen.queryByText('Past')).toBeNull();
  });

  describe('groups', () => {
    // "Today" is 15 June 2026 (12:00 local).
    const boundary = [
      dto('ends-today', 'Ends today', 'Bergen', 'NO', '2026-06-10', '2026-06-15'),
      dto('starts-today', 'Starts today', 'Oslo', 'NO', '2026-06-15', '2026-06-20'),
      dto('one-day-today', 'One day today', 'Ghent', 'BE', '2026-06-15', '2026-06-15'),
      dto('tomorrow', 'Starts tomorrow', 'Seville', 'ES', '2026-06-16', '2026-06-18'),
      dto('yesterday', 'Ended yesterday', 'Porto', 'PT', '2026-06-10', '2026-06-14'),
    ];
    const headings = () =>
      screen
        .getAllByRole('header')
        .map((h) => h.props.children)
        .filter((name) => name !== 'My Trips');
    const labelOf = (name: string) =>
      screen.getByLabelText(new RegExp(`^${name}\\.`)).props.accessibilityLabel as string;

    it('puts a trip in progress under Active now, the boundary days included', async () => {
      listMock.mockResolvedValue(boundary);
      await renderScreen();
      await screen.findByText('Ends today');

      expect(headings()).toEqual(['Active now', 'Upcoming', 'Past trips']);
      expect(labelOf('Ends today')).toMatch(/Day 6 of 6\. Active now\.$/);
      expect(labelOf('Starts today')).toMatch(/Day 1 of 6\. Active now\.$/);
      expect(labelOf('One day today')).toMatch(/Day 1 of 1\. Active now\.$/);
      expect(labelOf('Starts tomorrow')).toMatch(/Starts tomorrow\.$/);
      expect(labelOf('Ended yesterday')).toMatch(/Past\.$/);
    });

    it('orders each group: active by the day it ends (then starts), upcoming by start, past latest first', async () => {
      listMock.mockResolvedValue([
        ...boundary,
        dto('later', 'Later', 'Rome', 'IT', '2026-09-01', '2026-09-04'),
        dto('older', 'Older', 'Nice', 'FR', '2025-01-01', '2025-01-04'),
      ]);
      await renderScreen();
      await screen.findByText('Later');
      const order = screen
        .getAllByRole('link')
        .map((link) => (link.props.accessibilityLabel as string).split('.')[0]);
      expect(order).toEqual([
        'Ends today',
        'One day today',
        'Starts today',
        'Starts tomorrow',
        'Later',
        'Ended yesterday',
        'Older',
      ]);
    });

    it('hides every group that is empty, and says nothing about it', async () => {
      listMock.mockResolvedValue([boundary[4]]);
      await renderScreen();
      await screen.findByText('Ended yesterday');
      expect(headings()).toEqual(['Past trips']);
      expect(screen.queryByText(/No upcoming trips/)).toBeNull();
      expect(screen.queryByText(/past trips will show up/)).toBeNull();
      // The way to a new trip stays at the top.
      expect(screen.getByRole('button', { name: 'New trip' })).toBeTruthy();
    });

    it('classifies by calendar day: the time of day cannot move a boundary', async () => {
      jest.setSystemTime(new Date(2026, 5, 15, 23, 59, 59));
      listMock.mockResolvedValue(boundary);
      await renderScreen();
      await screen.findByText('Ends today');
      expect(labelOf('Ends today')).toMatch(/Active now\.$/);
      expect(labelOf('Ended yesterday')).toMatch(/Past\.$/);
    });
  });

  describe('a card', () => {
    const LONG =
      'A very long trip title that goes on: Interrail across Central Europe, the Balkans and the Adriatic coast, 2027';

    it('lets the title take two lines and keeps the complete title in its name', async () => {
      listMock.mockResolvedValue([
        dto('long', LONG, 'Ljubljana', 'SI', '2027-06-01', '2027-06-20'),
      ]);
      await renderScreen();
      const title = await screen.findByText(LONG);
      expect(title.props.numberOfLines).toBe(2);
      expect(screen.getByLabelText(new RegExp(`^${LONG}\\. Ljubljana, Slovenia\\.`))).toBeTruthy();
    });

    it('says how many travel only when the list says and there is more than one', async () => {
      listMock.mockResolvedValue([
        { ...dto('solo', 'Just me', 'Bern', 'CH', '2027-02-01', '2027-02-03'), memberCount: 1 },
        {
          ...dto('four', 'The four of us', 'Graz', 'AT', '2027-03-01', '2027-03-03'),
          memberCount: 4,
        },
        dto('unknown', 'No count', 'Linz', 'AT', '2027-04-01', '2027-04-03'),
      ]);
      await renderScreen();
      await screen.findByText('Just me');
      expect(screen.getAllByText(/travellers?/)).toHaveLength(1);
      expect(screen.getByText('Starts in 259 days · 4 travellers')).toBeTruthy();
      expect(screen.queryByText(/0 traveller/)).toBeNull();
    });

    it('has no initial and no status chip, with or without a cover', async () => {
      listMock.mockResolvedValue(TRIPS);
      await renderScreen();
      await screen.findByText('Spring in Lisbon');
      for (const initial of ['L', 'K', 'M']) {
        expect(screen.queryByText(initial, { includeHiddenElements: true })).toBeNull();
      }
      expect(screen.queryByText('Past')).toBeNull();
      expect(screen.queryByText('Active')).toBeNull();
    });
  });

  describe('pending invitations', () => {
    const invitation = {
      id: 'inv-1',
      status: 'PENDING',
      createdAt: '2026-06-01T00:00:00Z',
      expiresAt: '2026-07-01T00:00:00Z',
      trip: {
        name: 'Greek islands',
        destinationCity: 'Naxos',
        destinationCountry: 'GR',
        startDate: '2027-06-01',
        endDate: '2027-06-09',
      },
      invitedBy: { displayName: 'Dora' },
    };

    it('stay above the groups of trips, so they are the first thing found', async () => {
      mockInbox = [invitation];
      listMock.mockResolvedValue(TRIPS);
      await renderScreen();
      const invite = await screen.findByText('Greek islands');
      await screen.findByText('Spring in Lisbon');
      const all = screen.getAllByText(/.+/).map((n) => n);
      const position = (text: string) => all.findIndex((n) => n.props.children === text);
      expect(position('Greek islands')).toBeLessThan(position('Upcoming'));
      expect(invite).toBeTruthy();
    });

    it('are still there when there are no trips at all', async () => {
      mockInbox = [invitation];
      listMock.mockResolvedValue([]);
      await renderScreen();
      expect(await screen.findByText('Greek islands')).toBeTruthy();
      expect(await screen.findByText('No trips yet')).toBeTruthy();
    });
  });

  it('the New trip button opens the form', async () => {
    listMock.mockResolvedValue(TRIPS);
    await renderScreen();
    await screen.findByText('Spring in Lisbon');
    await fireEvent.press(screen.getByRole('button', { name: 'New trip' }));
    expect(router.push).toHaveBeenCalledWith('/trips/new');
  });

  describe('a list that may be out of date', () => {
    const NEW_TRIP = dto('d', 'Late arrival', 'Porto', 'PT', '2027-05-01', '2027-05-04');
    const tripsKey = ['trips', 'user-1', 'list'];

    async function showSavedList() {
      listMock.mockResolvedValueOnce(TRIPS.slice(0, 1));
      const client = await renderScreen();
      await screen.findByText('Spring in Lisbon');
      return client;
    }
    /** What a trip creation with an unknown outcome does, then leaving and coming back. */
    async function markInvalidAndComeBack(client: QueryClient) {
      await act(async () => {
        await client.invalidateQueries({ queryKey: tripsKey, refetchType: 'none' });
      });
      await act(async () => setFocused(false));
      await act(async () => setFocused(true));
    }

    it('shows no refresh notice while everything is up to date', async () => {
      await showSavedList();
      expect(screen.queryByText(/Refreshing/)).toBeNull();
      expect(screen.queryByText(/saved results/)).toBeNull();
    });

    it('does not fetch again on focus when nothing was marked invalid (the list is still fresh)', async () => {
      await showSavedList();
      await act(async () => setFocused(false));
      await act(async () => setFocused(true));
      expect(listMock).toHaveBeenCalledTimes(1);
    });

    it('fetches again on focus once marked invalid, keeping the saved trips visible meanwhile', async () => {
      const client = await showSavedList();
      let answer!: (trips: TripDto[]) => void;
      listMock.mockReturnValueOnce(new Promise<TripDto[]>((resolve) => (answer = resolve)));
      await markInvalidAndComeBack(client);

      expect(listMock).toHaveBeenCalledTimes(2);
      expect(await screen.findByText('Refreshing your trips...')).toBeTruthy();
      expect(screen.getByText('Spring in Lisbon')).toBeTruthy();

      await act(async () => answer([TRIPS[0], NEW_TRIP]));
      expect(await screen.findByText('Late arrival')).toBeTruthy();
      await waitFor(() => expect(screen.queryByText(/Refreshing/)).toBeNull());
      expect(screen.queryByText(/saved results/)).toBeNull();
    });

    it('says the trips are saved ones, with a Retry, when the follow-up request fails', async () => {
      const client = await showSavedList();
      listMock.mockRejectedValueOnce(new ApiError('http', 504, 'Gateway timeout'));
      await markInvalidAndComeBack(client);

      expect(
        await screen.findByText("Showing saved results. We couldn't refresh your trips."),
      ).toBeTruthy();
      // The saved trips stay, and this is not the full-screen error.
      expect(screen.getByText('Spring in Lisbon')).toBeTruthy();
      expect(screen.queryByText('Could not load your trips')).toBeNull();
      expect(screen.queryByText(/Refreshing/)).toBeNull();

      listMock.mockResolvedValueOnce([TRIPS[0], NEW_TRIP]);
      await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('Late arrival')).toBeTruthy();
      expect(screen.queryByText(/saved results/)).toBeNull();
    });

    it('keeps trying on every focus until a refresh works', async () => {
      const client = await showSavedList();
      listMock.mockRejectedValueOnce(new ApiError('http', 500, 'boom'));
      await markInvalidAndComeBack(client);
      await screen.findByText(/saved results/);
      listMock.mockResolvedValueOnce([TRIPS[0], NEW_TRIP]);
      await act(async () => setFocused(false));
      await act(async () => setFocused(true));
      expect(await screen.findByText('Late arrival')).toBeTruthy();
      expect(listMock).toHaveBeenCalledTimes(3);
    });

    it('shows the full error with a retry when there is nothing saved to show', async () => {
      listMock.mockRejectedValueOnce(new ApiError('http', 504, 'x'));
      await renderScreen();
      expect(await screen.findByText('Could not load your trips')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });
  });

  describe('created toast', () => {
    const toasts = () => screen.queryAllByText('Trip created');

    it('shows one success toast naming the trip, then removes the parameter from the URL', async () => {
      (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'b' });
      listMock.mockResolvedValue(TRIPS);
      await renderScreen();
      expect(await screen.findByText('Trip created')).toBeTruthy();
      expect(screen.getAllByText('Cherry blossoms').length).toBeGreaterThan(0);
      expect(toasts()).toHaveLength(1);
      expect(screen.getByTestId('toast-trip-created:b')).toBeTruthy();
      expect(mockSetParams).toHaveBeenCalledWith({ created: undefined });
    });

    it('replaces the old inline banner: no banner text and no Dismiss button on the page', async () => {
      (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'b' });
      listMock.mockResolvedValue(TRIPS);
      await renderScreen();
      await screen.findByText('Trip created');
      expect(screen.queryByText(/Trip "Cherry blossoms" created\./)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeTruthy();
    });

    it('stays after the parameter has been cleared', async () => {
      (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'b' });
      listMock.mockResolvedValue(TRIPS);
      await renderScreen();
      await screen.findByText('Trip created');
      (useLocalSearchParams as jest.Mock).mockReturnValue({});
      await fireEvent.press(screen.getByRole('button', { name: 'New trip' }));
      expect(toasts()).toHaveLength(1);
    });

    it('ignores an id that is not one of the loaded trips (no text from the URL is shown)', async () => {
      (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'Hello <b>there</b>' });
      listMock.mockResolvedValue(TRIPS);
      await renderScreen();
      await screen.findByText('Spring in Lisbon');
      await waitFor(() => expect(mockSetParams).toHaveBeenCalled());
      expect(toasts()).toHaveLength(0);
      expect(screen.queryByText(/there/)).toBeNull();
    });

    it('shows nothing without the parameter', async () => {
      listMock.mockResolvedValue(TRIPS);
      await renderScreen();
      await screen.findByText('Spring in Lisbon');
      expect(toasts()).toHaveLength(0);
      expect(mockSetParams).not.toHaveBeenCalled();
    });

    describe('a bounded wait for the trip (no late or unrelated notifications)', () => {
      const LATE = dto('z', 'Late arrival', 'Porto', 'PT', '2027-05-01', '2027-05-04');
      beforeEach(() => {
        // Here the timers are faked too: the wait is ten seconds.
        jest.useRealTimers();
        jest.useFakeTimers({ now: new Date(2026, 5, 15, 12, 0, 0) });
        (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'z' });
      });
      const elapse = (ms: number) =>
        act(async () => {
          await jest.advanceTimersByTimeAsync(ms);
        });
      const refetchWith = async (trips: TripDto[]) => {
        listMock.mockResolvedValue(trips);
        await act(async () => {
          await client.invalidateQueries();
        });
      };

      it('shows the toast once when the trip appears in time', async () => {
        listMock.mockResolvedValue(TRIPS);
        await renderScreen();
        await elapse(CREATED_NOTICE_WAIT_MS - 2_000);
        expect(toasts()).toHaveLength(0);
        await refetchWith([...TRIPS, LATE]);
        expect(await screen.findByTestId('toast-trip-created:z')).toBeTruthy();
        // The wait is over once it has been shown: nothing more happens, ever.
        await elapse(CREATED_NOTICE_WAIT_MS * 3);
        await refetchWith([...TRIPS, LATE]);
        expect(toasts()).toHaveLength(1);
      });

      it('does not show it when the trip only appears after the wait, nor after any later refetch', async () => {
        listMock.mockResolvedValue(TRIPS);
        await renderScreen();
        await elapse(CREATED_NOTICE_WAIT_MS + 500);
        await refetchWith([...TRIPS, LATE]);
        expect(await screen.findByText('Late arrival')).toBeTruthy();
        expect(toasts()).toHaveLength(0);
        await refetchWith([...TRIPS, LATE]);
        await act(async () => setFocused(false));
        await act(async () => setFocused(true));
        expect(toasts()).toHaveLength(0);
      });

      it('does not show it after the user left the screen, even if the trip then appears', async () => {
        listMock.mockResolvedValue(TRIPS);
        await renderScreen();
        await elapse(1_000);
        await act(async () => setFocused(false)); // went to another tab
        await act(async () => setFocused(true)); // and came back
        await refetchWith([...TRIPS, LATE]);
        expect(await screen.findByText('Late arrival')).toBeTruthy();
        expect(toasts()).toHaveLength(0);
      });
    });

    describe('exactly once', () => {
      beforeEach(() => {
        (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'b' });
        listMock.mockResolvedValue(TRIPS);
      });

      it('in strict mode, where effects run twice', async () => {
        // React Native's Animated reads findNodeHandle, which warns in StrictMode: not under test.
        jest.spyOn(console, 'error').mockImplementation(() => {});
        client = createQueryClient({ retryDelay: 0 });
        await render(<StrictMode>{tree(client)}</StrictMode>);
        await screen.findByText('Trip created');
        expect(toasts()).toHaveLength(1);
      });

      it('survives the list refreshing (a refetch is not a second creation)', async () => {
        await renderScreen();
        await screen.findByText('Trip created');
        await act(async () => {
          await client.invalidateQueries();
        });
        expect(toasts()).toHaveLength(1);
      });

      it('does not come back after it is dismissed, even if the parameter lingers or focus returns', async () => {
        await renderScreen();
        await screen.findByText('Trip created');
        await fireEvent.press(screen.getByRole('button', { name: 'Dismiss notification' }));
        await waitFor(() => expect(toasts()).toHaveLength(0));
        await act(async () => setFocused(false));
        await act(async () => setFocused(true));
        expect(toasts()).toHaveLength(0);
      });

      it('a different trip id later shows its own toast, once', async () => {
        const first = await render(tree((client = createQueryClient({ retryDelay: 0 }))));
        await screen.findByText('Trip created');
        expect(screen.getByTestId('toast-trip-created:b')).toBeTruthy();
        (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'a' });
        await first.rerender(tree(client));
        expect(await screen.findByTestId('toast-trip-created:a')).toBeTruthy();
        expect(screen.getByTestId('toast-trip-created:b')).toBeTruthy();
      });
    });
  });
});

describe('My Trips: pull-to-refresh', () => {
  const pullControl = () => {
    const roots = [screen.root!, ...screen.root!.queryAll((n) => n.type === 'RCTScrollView')];
    const scroller = roots.find((n) => n.type === 'RCTScrollView')!;
    return (
      scroller.props.refreshControl as { props: { onRefresh: () => void; refreshing: boolean } }
    ).props;
  };

  it('reads the trips again through the query cache, once, and shows what came back', async () => {
    listMock.mockResolvedValueOnce([TRIPS[0]]);
    await renderScreen();
    await screen.findByText('Spring in Lisbon');
    listMock.mockResolvedValueOnce([TRIPS[0], TRIPS[1]]);
    await act(async () => pullControl().onRefresh());
    expect(await screen.findByText('Cherry blossoms')).toBeTruthy();
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(pullControl().refreshing).toBe(false);
  });

  it('keeps the saved trips and says so when the read fails, then recovers', async () => {
    listMock.mockResolvedValueOnce([TRIPS[0]]);
    await renderScreen();
    await screen.findByText('Spring in Lisbon');
    listMock.mockRejectedValueOnce(new ApiError('network', 0, 'offline'));
    await act(async () => pullControl().onRefresh());
    expect(screen.getByText('Spring in Lisbon')).toBeTruthy();
    expect(await screen.findByText(/Showing saved results/)).toBeTruthy();
    expect(pullControl().refreshing).toBe(false);
    listMock.mockResolvedValueOnce([TRIPS[0], TRIPS[2]]);
    await act(async () => pullControl().onRefresh());
    expect(await screen.findByText('Old souks')).toBeTruthy();
    expect(screen.queryByText(/Showing saved results/)).toBeNull();
  });
});
