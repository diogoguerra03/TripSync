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
jest.mock('@/api/invitations', () => ({ listMyInvitations: async () => [] }));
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

  it('lists trips under Upcoming and Past from the dates, with name and destination', async () => {
    listMock.mockResolvedValue(TRIPS);
    await renderScreen();
    expect(await screen.findByText('Spring in Lisbon')).toBeTruthy();

    expect(screen.getByRole('header', { name: 'Upcoming' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Past' })).toBeTruthy();
    expect(screen.getByText('Lisbon, Portugal')).toBeTruthy();
    expect(screen.getByText('Kyoto, Japan')).toBeTruthy();
    expect(screen.getByText('Marrakech, Morocco')).toBeTruthy();
    expect(screen.getByText('12 Mar - 18 Mar 2027')).toBeTruthy();
    // The API has no participant count: the card must not invent one.
    expect(screen.queryByText(/traveler/)).toBeNull();

    // Each card says which section it is in; the one that ended in May is past.
    expect(
      screen.getByLabelText('Old souks. Marrakech, Morocco. 20 May - 27 May 2026. Past.'),
    ).toBeTruthy();
    expect(
      screen.getByLabelText('Spring in Lisbon. Lisbon, Portugal. 12 Mar - 18 Mar 2027. Upcoming.'),
    ).toBeTruthy();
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
      await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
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
    const toasts = () => screen.queryAllByText('Trip created!');

    it('shows one success toast naming the trip, then removes the parameter from the URL', async () => {
      (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'b' });
      listMock.mockResolvedValue(TRIPS);
      await renderScreen();
      expect(await screen.findByText('Trip created!')).toBeTruthy();
      expect(screen.getAllByText('Cherry blossoms').length).toBeGreaterThan(0);
      expect(toasts()).toHaveLength(1);
      expect(screen.getByTestId('toast-trip-created:b')).toBeTruthy();
      expect(mockSetParams).toHaveBeenCalledWith({ created: undefined });
    });

    it('replaces the old inline banner: no banner text and no Dismiss button on the page', async () => {
      (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'b' });
      listMock.mockResolvedValue(TRIPS);
      await renderScreen();
      await screen.findByText('Trip created!');
      expect(screen.queryByText(/Trip "Cherry blossoms" created\./)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeTruthy();
    });

    it('stays after the parameter has been cleared', async () => {
      (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'b' });
      listMock.mockResolvedValue(TRIPS);
      await renderScreen();
      await screen.findByText('Trip created!');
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
        await screen.findByText('Trip created!');
        expect(toasts()).toHaveLength(1);
      });

      it('survives the list refreshing (a refetch is not a second creation)', async () => {
        await renderScreen();
        await screen.findByText('Trip created!');
        await act(async () => {
          await client.invalidateQueries();
        });
        expect(toasts()).toHaveLength(1);
      });

      it('does not come back after it is dismissed, even if the parameter lingers or focus returns', async () => {
        await renderScreen();
        await screen.findByText('Trip created!');
        await fireEvent.press(screen.getByRole('button', { name: 'Dismiss notification' }));
        await waitFor(() => expect(toasts()).toHaveLength(0));
        await act(async () => setFocused(false));
        await act(async () => setFocused(true));
        expect(toasts()).toHaveLength(0);
      });

      it('a different trip id later shows its own toast, once', async () => {
        const first = await render(tree((client = createQueryClient({ retryDelay: 0 }))));
        await screen.findByText('Trip created!');
        expect(screen.getByTestId('toast-trip-created:b')).toBeTruthy();
        (useLocalSearchParams as jest.Mock).mockReturnValue({ created: 'a' });
        await first.rerender(tree(client));
        expect(await screen.findByTestId('toast-trip-created:a')).toBeTruthy();
        expect(screen.getByTestId('toast-trip-created:b')).toBeTruthy();
      });
    });
  });
});
