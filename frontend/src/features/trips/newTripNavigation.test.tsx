import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';
import { router } from 'expo-router';
import { Platform, Text } from 'react-native';

import { supabase } from '@/lib/supabase';

import { ApiError } from '@/api/client';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { createTrip, listTrips, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import NewTrip from '@/app/trips/new';
import MyTrips from '@/app/(tabs)/index';
import NotFound from '@/app/+not-found';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';

/**
 * Real expo-router with the app's real root navigator, trips layout and screens. Only the network
 * (api/trips), the session (AuthProvider) and the tab navigator (a plain Slot) are stand-ins.
 */

type Status = 'loading' | 'signedIn' | 'signedOut';
let mockStatus: Status = 'signedIn';
let mockUserId = 'user-1';
const mockSubscribers = new Set<() => void>();
function setStatus(next: Status) {
  mockStatus = next;
  mockSubscribers.forEach((cb) => cb());
}
function setUser(id: string) {
  mockUserId = id;
  mockSubscribers.forEach((cb) => cb());
}

jest.mock('@/features/auth/AuthProvider', () => {
  const { useSyncExternalStore: useStore } = jest.requireActual('react');
  return {
    useAuth: () => {
      const subscribe = (cb: () => void) => {
        mockSubscribers.add(cb);
        return () => mockSubscribers.delete(cb);
      };
      const status = useStore(subscribe, () => mockStatus);
      const userId = useStore(subscribe, () => mockUserId);
      return { status, user: { id: userId } };
    },
  };
});
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/trips', () => ({ listTrips: jest.fn(), createTrip: jest.fn() }));
// My Trips also shows the pending-invitations card; here the inbox is always empty.
jest.mock('@/api/invitations', () => ({ listMyInvitations: async () => [] }));

const listMock = listTrips as jest.Mock;
const createMock = createTrip as jest.Mock;

const existing: TripDto = {
  id: 'old',
  name: 'Old souks',
  destinationCity: 'Marrakech',
  destinationCountry: 'MA',
  startDate: '2026-05-20',
  endDate: '2026-05-27',
  description: null,
  ownerId: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};
const made: TripDto = {
  ...existing,
  id: 'new-1',
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2027-03-12',
  endDate: '2027-03-18',
};

function screenText(name: string) {
  function Stub() {
    return <Text>{`screen:${name}`}</Text>;
  }
  return Stub;
}

let client = createQueryClient({ retryDelay: 0 });

seedCurrentUsers(client);
function Root() {
  return (
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RootNavigator />
      </FeedbackProvider>
    </QueryClientProvider>
  );
}

const routes = {
  // The real root layout's anchor, so a direct visit to /trips/new starts with My Trips below.
  _layout: { default: Root, unstable_settings },
  '(auth)/_layout': () => {
    const { Slot } = jest.requireActual('expo-router');
    return <Slot />;
  },
  '(auth)/login': screenText('login'),
  '(tabs)/_layout': () => {
    const { Slot } = jest.requireActual('expo-router');
    return <Slot />;
  },
  '(tabs)/index': MyTrips,
  '(tabs)/profile': screenText('profile'),
  'trips/new': NewTrip,
  '+not-found': NotFound,
};

/** The dashboard under the dialog is mounted but hidden from assistive technology. */
const behind = { includeHiddenElements: true };

async function fillAndCreate() {
  await fireEvent.changeText(screen.getByLabelText('Trip name'), 'Spring in Lisbon');
  await fireEvent.changeText(screen.getByLabelText('Destination city'), 'Lisbon');
  await fireEvent(screen.getByLabelText('Destination country'), 'focus');
  await fireEvent.changeText(screen.getByLabelText('Destination country'), 'Portugal');
  await fireEvent.press(screen.getByRole('button', { name: 'Portugal' }));
  await fireEvent.changeText(screen.getByLabelText('Start date'), '20270312');
  await fireEvent.changeText(screen.getByLabelText('End date'), '20270318');
  await fireEvent.press(screen.getByRole('button', { name: 'Create trip' }));
}

beforeEach(() => {
  jest.clearAllMocks();
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  setStatus('signedIn');
  setUser('user-1');
  listMock.mockResolvedValue([existing]);
});
afterEach(() => client && clearQueryClient(client));

describe('navigation to and from the New trip form', () => {
  it('a signed-out deep link to /trips/new ends on the Sign in screen', async () => {
    setStatus('signedOut');
    await renderRouter(routes, { initialUrl: '/trips/new' });
    expect(screen.getByText('screen:login')).toBeTruthy();
    expect(screen).toHavePathname('/login');
    expect(screen.queryByText('New trip')).toBeNull();
  });

  it('New trip on My Trips opens a dialog over My Trips, which stays on screen', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'New trip' }));
    expect(screen).toHavePathname('/trips/new');
    expect(screen.getByRole('header', { name: 'New trip' })).toBeTruthy();
    expect(screen.getByText('Where are you going, and when?')).toBeTruthy();
    expect(screen.getByLabelText('Trip name')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    // The dashboard (title and trips) is still mounted behind the dialog, and hidden from
    // assistive technology while the dialog is open.
    expect(screen.getByText('My Trips', behind)).toBeTruthy();
    expect(screen.getByText('Old souks', behind)).toBeTruthy();
    expect(screen.queryByText('My Trips')).toBeNull();
  });

  it('a signed-in direct visit to /trips/new (reload) shows the dialog over My Trips', async () => {
    await renderRouter(routes, { initialUrl: '/trips/new' });
    expect(screen).toHavePathname('/trips/new');
    expect(screen.getByLabelText('Trip name')).toBeTruthy();
    expect(await screen.findByText('Old souks', behind)).toBeTruthy();
  });

  it('the dialog is announced as a modal dialog named by its title', async () => {
    await renderRouter(routes, { initialUrl: '/trips/new' });
    const dialog = screen.getByTestId('modal-dialog');
    expect(dialog.props.role).toBe('dialog');
    expect(dialog.props['aria-modal']).toBe(true);
    expect(dialog.props.accessibilityViewIsModal).toBe(true);
    const title = screen.getByRole('header', { name: 'New trip' });
    expect(dialog.props['aria-labelledby']).toBe(title.props.id);
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('creating a trip returns to My Trips with the new trip and a notice', async () => {
    createMock.mockImplementation(async () => {
      listMock.mockResolvedValue([existing, made]);
      return made;
    });
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'New trip' }));
    await fillAndCreate();

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Trip created!')).toBeTruthy();
    expect(screen).toHavePathname('/');
    // The one-time parameter is removed from the URL.
    await waitFor(() => expect(screen).not.toHaveSearchParams({ created: 'new-1' }));
    expect(screen).toHaveSearchParams({});
    expect(screen.getByText('Lisbon, Portugal')).toBeTruthy();
    expect(screen.queryByLabelText('Trip name')).toBeNull();
  });

  it('Cancel and Close return to the dashboard when there is history', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'New trip' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen).toHavePathname('/');
    expect(screen.queryByLabelText('Trip name')).toBeNull();
    expect(screen.getByText('Old souks')).toBeTruthy();

    await fireEvent.press(await screen.findByRole('button', { name: 'New trip' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen).toHavePathname('/');
    expect(screen.queryByLabelText('Trip name')).toBeNull();
  });

  it('keeps what the dashboard was showing (its queries are not read again)', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Old souks');
    expect(listMock).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'New trip' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Old souks')).toBeTruthy();
    expect(listMock).toHaveBeenCalledTimes(1);
  });

  it.each(['Cancel', 'Close'])(
    '%s on a directly opened /trips/new goes to My Trips',
    async (label) => {
      await renderRouter(routes, { initialUrl: '/trips/new' });
      await fireEvent.press(screen.getByRole('button', { name: label }));
      expect(screen).toHavePathname('/');
      expect(await screen.findByText('Old souks')).toBeTruthy();
      expect(screen.queryByLabelText('Trip name')).toBeNull();
    },
  );

  it('signing out while on the form lands on the Sign in screen', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'New trip' }));
    expect(screen).toHavePathname('/trips/new');

    await act(async () => setStatus('signedOut'));
    expect(screen.getByText('screen:login')).toBeTruthy();
    expect(screen).toHavePathname('/login');
    expect(screen.queryByLabelText('Trip name')).toBeNull();
  });
});

/** The "Discard changes?" confirmation, answered "Discard changes". */
async function discard() {
  await fireEvent.press(await screen.findByRole('button', { name: 'Discard changes' }));
}

async function openForm() {
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(await screen.findByRole('button', { name: 'New trip' }));
  expect(screen).toHavePathname('/trips/new');
}

describe('a creation whose outcome is unknown', () => {
  const failures: [string, () => Error][] = [
    ['a network error', () => new ApiError('network', 0, 'offline')],
    ['a 504', () => new ApiError('http', 504, 'Gateway timeout')],
    ['a 201 with an unreadable body', () => new ApiError('invalid_response', 201, 'garbage')],
  ];

  it.each(failures)(
    '%s: My Trips is read again from the server, marked as refreshing, and shows the trip the server did create',
    async (_label, makeError) => {
      createMock.mockRejectedValue(makeError());
      await openForm();
      await fillAndCreate();

      // One message, no navigation, and the POST was sent exactly once.
      expect(await screen.findByText(/We couldn't confirm the trip was created/)).toBeTruthy();
      expect(screen).toHavePathname('/trips/new');
      expect(createMock).toHaveBeenCalledTimes(1);
      expect(listMock).toHaveBeenCalledTimes(1);

      // The server did create it after all: the next read of the list has it.
      let answer!: (trips: TripDto[]) => void;
      listMock.mockReturnValueOnce(new Promise<TripDto[]>((resolve) => (answer = resolve)));
      await fireEvent.press(screen.getByRole('button', { name: 'View My Trips' }));
      expect(screen).toHavePathname('/');

      // A fresh request is made on arrival, and the saved list is shown as such meanwhile.
      expect(await screen.findByText('Refreshing your trips...')).toBeTruthy();
      expect(screen.getByText('Old souks')).toBeTruthy();
      expect(listMock).toHaveBeenCalledTimes(2);

      await act(async () => answer([existing, made]));
      expect(await screen.findByText('Spring in Lisbon')).toBeTruthy();
      await waitFor(() => expect(screen.queryByText(/Refreshing/)).toBeNull());
      // No success notice (the app does not know it was created), and no second trip.
      expect(screen.queryByText(/created\./)).toBeNull();
      expect(createMock).toHaveBeenCalledTimes(1);
    },
  );

  it('when the follow-up request fails too: saved trips, an explicit error and a Retry', async () => {
    createMock.mockRejectedValue(new ApiError('timeout', 0, 'slow'));
    await openForm();
    await fillAndCreate();
    await screen.findByText(/We couldn't confirm the trip was created/);

    listMock.mockRejectedValueOnce(new ApiError('http', 504, 'Gateway timeout'));
    await fireEvent.press(screen.getByRole('button', { name: 'View My Trips' }));
    expect(
      await screen.findByText("Showing saved results. We couldn't refresh your trips."),
    ).toBeTruthy();
    expect(screen.getByText('Old souks')).toBeTruthy();

    listMock.mockResolvedValueOnce([existing, made]);
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Spring in Lisbon')).toBeTruthy();
    expect(screen.queryByText(/saved results/)).toBeNull();
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('a definitive refusal (409) does not mark the list or read it again', async () => {
    createMock.mockRejectedValue(new ApiError('http', 409, 'conflict'));
    await openForm();
    await fillAndCreate();
    expect(await screen.findByText('Something went wrong. Try again.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View My Trips' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await discard();
    expect(screen).toHavePathname('/');
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Refreshing/)).toBeNull();
  });
});

describe('leaving the form or switching account while the request runs', () => {
  let finish!: (trip: TripDto) => void;
  beforeEach(() => {
    createMock.mockImplementation(() => new Promise<TripDto>((resolve) => (finish = resolve)));
  });

  it('locks Close, Cancel and the backdrop while saving, and the hardware/browser back cannot leave', async () => {
    await openForm();
    await fillAndCreate();
    expect(screen.getByRole('button', { name: 'Close' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByRole('button', { name: 'Cancel' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await fireEvent.press(screen.getByTestId('modal-backdrop', behind));
    expect(screen).toHavePathname('/trips/new');
    await act(async () => router.back());
    expect(screen).toHavePathname('/trips/new');

    // Completing still works from the screen the user is on, and lifts the lock itself.
    listMock.mockResolvedValue([existing, made]);
    await act(async () => finish(made));
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(await screen.findByText('Trip created!')).toBeTruthy();
  });

  it('signing out mid-request lands on Sign in, and a late answer does not navigate to My Trips', async () => {
    await openForm();
    await fillAndCreate();
    await act(async () => setStatus('signedOut'));
    expect(screen.getByText('screen:login')).toBeTruthy();
    expect(screen).toHavePathname('/login');

    await act(async () => finish(made));
    expect(screen).toHavePathname('/login');
    expect(screen.queryByText(/created\./)).toBeNull();
    expect(screen.queryByText('Spring in Lisbon')).toBeNull();
  });

  it('another account signing in mid-request: no navigation, and its cache is left alone', async () => {
    await openForm();
    await fillAndCreate();
    client.setQueryData(['trips', 'user-2', 'list'], [existing]);
    await act(async () => setUser('user-2'));
    await act(async () => finish(made));

    expect(screen).toHavePathname('/trips/new');
    expect(screen.getByText(/account changed/)).toBeTruthy();
    expect(client.getQueryData(['trips', 'user-2', 'list'])).toEqual([existing]);
    // The trip belongs to user 1 and goes into user 1's entries only.
    expect(client.getQueryData(['trips', 'user-1', 'list'])).toContainEqual(made);
  });

  it('a result for a form that is no longer the screen on top does not navigate', async () => {
    await openForm();
    await fillAndCreate();
    // Something else comes on top of the form (a link, a notification), then the answer arrives.
    await act(async () => router.push('/profile'));
    expect(screen).toHavePathname('/profile');
    await act(async () => finish(made));
    expect(screen).toHavePathname('/profile');
  });
});

describe('dismissing the dialog', () => {
  it('a press on the backdrop closes it while nothing has been typed', async () => {
    await openForm();
    await fireEvent.press(screen.getByTestId('modal-backdrop', behind));
    expect(screen).toHavePathname('/');
    expect(screen.queryByLabelText('Trip name')).toBeNull();
  });

  it('a press on the backdrop does not throw typed input away: it asks first', async () => {
    await openForm();
    await fireEvent.changeText(screen.getByLabelText('Trip name'), 'Spring');
    await fireEvent.press(screen.getByTestId('modal-backdrop', behind));
    expect(await screen.findByText('Discard changes?')).toBeTruthy();
    expect(screen).toHavePathname('/trips/new');
    await fireEvent.press(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Trip name').props.value).toBe('Spring');
    // The explicit controls close it once the user agrees.
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await discard();
    expect(screen).toHavePathname('/');
  });

  describe('Escape on the web', () => {
    const realWindow = (globalThis as { window?: unknown }).window;
    let target: EventTarget;
    let restorePlatform: { restore: () => void };
    // The dialog decides one tick after the key (renderRouter runs on fake timers).
    const escape = () =>
      act(async () => {
        const event = new Event('keydown', { cancelable: true });
        Object.assign(event, { key: 'Escape' });
        target.dispatchEvent(event);
        await jest.advanceTimersByTimeAsync(5);
      });

    beforeEach(() => {
      restorePlatform = jest.replaceProperty(Platform, 'OS', 'web');
      target = new EventTarget();
      (globalThis as { window?: unknown }).window = target;
    });
    afterEach(async () => {
      await cleanup();
      restorePlatform.restore();
      (globalThis as { window?: unknown }).window = realWindow;
    });

    it('closes the dialog and shows My Trips', async () => {
      await openForm();
      await escape();
      expect(screen).toHavePathname('/');
      expect(screen.queryByLabelText('Trip name')).toBeNull();
      expect(screen.getByText('Old souks')).toBeTruthy();
    });

    it('closes a directly opened /trips/new onto My Trips', async () => {
      await renderRouter(routes, { initialUrl: '/trips/new' });
      await escape();
      expect(screen).toHavePathname('/');
      expect(await screen.findByText('Old souks')).toBeTruthy();
    });

    it('does nothing while the trip is being saved', async () => {
      createMock.mockImplementation(() => new Promise<TripDto>(() => {}));
      await openForm();
      await fillAndCreate();
      await escape();
      expect(screen).toHavePathname('/trips/new');
      expect(screen.getByLabelText('Trip name')).toBeTruthy();
    });

    it('asks before closing a dirty form, once per Escape; the next Escape answers the question', async () => {
      await openForm();
      await fireEvent.changeText(screen.getByLabelText('Trip name'), 'Spring');
      await escape();
      expect(await screen.findAllByText('Discard changes?')).toHaveLength(1);
      expect(screen).toHavePathname('/trips/new');
      // A second Escape belongs to the question (it means "keep editing"), not to the form below.
      await escape();
      expect(screen.queryByText('Discard changes?')).toBeNull();
      expect(screen).toHavePathname('/trips/new');
      expect(screen.getByLabelText('Trip name').props.value).toBe('Spring');
      // Escape again asks again, and "Discard changes" closes the dialog.
      await escape();
      await discard();
      expect(screen).toHavePathname('/');
    });
  });
});

describe('unsaved changes', () => {
  const question = () => screen.queryAllByText('Discard changes?');
  const type = () => fireEvent.changeText(screen.getByLabelText('Trip name'), 'Spring');

  it('a pristine form closes at once, by every route, without asking', async () => {
    await openForm();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen).toHavePathname('/');
    await fireEvent.press(await screen.findByRole('button', { name: 'New trip' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen).toHavePathname('/');
    await fireEvent.press(await screen.findByRole('button', { name: 'New trip' }));
    await act(async () => router.back());
    expect(screen).toHavePathname('/');
    expect(question()).toHaveLength(0);
  });

  it.each(['Close', 'Cancel'])(
    '%s on a dirty form asks first: "Keep editing" stays with the input, "Discard changes" leaves',
    async (label) => {
      await openForm();
      await type();
      await fireEvent.press(screen.getByRole('button', { name: label }));
      const dialog = await screen.findByTestId('alert-dialog');
      expect(dialog.props.role).toBe('alertdialog');
      expect(screen.getByText('Your unsaved trip details will be lost.')).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Keep editing' }));
      expect(question()).toHaveLength(0);
      expect(screen).toHavePathname('/trips/new');
      expect(screen.getByLabelText('Trip name').props.value).toBe('Spring');

      await fireEvent.press(screen.getByRole('button', { name: label }));
      await discard();
      expect(screen).toHavePathname('/');
      expect(screen.queryByLabelText('Trip name')).toBeNull();
      expect(question()).toHaveLength(0);
    },
  );

  it('pressing Close twice quickly shows one question, not two', async () => {
    await openForm();
    await type();
    const close = screen.getByRole('button', { name: 'Close' });
    await fireEvent.press(close);
    await fireEvent.press(close);
    expect(question()).toHaveLength(1);
  });

  it('the hardware/browser Back asks too, and leaves only when agreed', async () => {
    await openForm();
    await type();
    await act(async () => router.back());
    expect(await screen.findByText('Discard changes?')).toBeTruthy();
    expect(screen).toHavePathname('/trips/new');
    await fireEvent.press(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen).toHavePathname('/trips/new');
    expect(screen.getByLabelText('Trip name').props.value).toBe('Spring');

    await act(async () => router.back());
    await discard();
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(question()).toHaveLength(0);
  });

  it('a successful creation never asks, shows one success toast and no banner', async () => {
    createMock.mockImplementation(async () => {
      listMock.mockResolvedValue([existing, made]);
      return made;
    });
    await openForm();
    await fillAndCreate();
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(await screen.findAllByText('Trip created!')).toHaveLength(1);
    expect(question()).toHaveLength(0);
    expect(screen.queryByText(/created\./)).toBeNull();
  });

  it('an unknown outcome keeps the banner and View My Trips, shows no toast, and View My Trips never asks', async () => {
    createMock.mockRejectedValue(new ApiError('network', 0, 'x'));
    await openForm();
    await fillAndCreate();
    expect(await screen.findByText(/We couldn't confirm the trip was created/)).toBeTruthy();
    expect(screen.queryByText('Trip created!')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'View My Trips' }));
    expect(question()).toHaveLength(0);
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(screen.queryByText('Trip created!')).toBeNull();
  });

  it('after an unknown outcome the form still asks before closing (the input is still there)', async () => {
    createMock.mockRejectedValue(new ApiError('network', 0, 'x'));
    await openForm();
    await fillAndCreate();
    await screen.findByText(/We couldn't confirm the trip was created/);
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await discard();
    expect(screen).toHavePathname('/');
  });

  it('does not ask while the request runs: dismissal stays locked', async () => {
    createMock.mockImplementation(() => new Promise<TripDto>(() => {}));
    await openForm();
    await fillAndCreate();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await fireEvent.press(screen.getByTestId('modal-backdrop', behind));
    await act(async () => router.back());
    expect(question()).toHaveLength(0);
    expect(screen).toHavePathname('/trips/new');
  });

  it('signing out with the question open closes it and lands on Sign in', async () => {
    await openForm();
    await type();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Discard changes?')).toBeTruthy();
    await act(async () => setStatus('signedOut'));
    expect(screen.getByText('screen:login')).toBeTruthy();
    expect(screen).toHavePathname('/login');
    expect(question()).toHaveLength(0);
    expect(screen.queryByLabelText('Trip name')).toBeNull();
  });

  it('signing out of a dirty form is not blocked or questioned', async () => {
    await openForm();
    await type();
    await act(async () => setStatus('signedOut'));
    expect(screen.getByText('screen:login')).toBeTruthy();
    expect(question()).toHaveLength(0);
  });

  it('another account signing in with the question open answers it "no" and closes it', async () => {
    await openForm();
    await type();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await screen.findByText('Discard changes?');
    await act(async () => setUser('user-2'));
    expect(question()).toHaveLength(0);
    expect(screen).toHavePathname('/trips/new');
  });
});

describe('a creation that never answers', () => {
  // The api module is mocked above; the deadline is a constant of the real one.
  const { CREATE_TRIP_DEADLINE_MS } =
    jest.requireActual<typeof import('@/api/trips')>('@/api/trips');
  const sessionMock = supabase.auth.getSession as jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    // The real createTrip (with its overall deadline) over a session read that hangs.
    createMock.mockImplementation((...args: unknown[]) =>
      (jest.requireActual('@/api/trips') as typeof import('@/api/trips')).createTrip(
        ...(args as Parameters<typeof createTrip>),
      ),
    );
    sessionMock.mockReturnValue(new Promise(() => {}));
  });
  afterEach(() => jest.useRealTimers());

  it('locks the dialog, then after the deadline reports an unknown outcome and lets go', async () => {
    await openForm();
    await fillAndCreate();

    // Saving: nothing closes it, and the POST has not been sent (there is no token yet).
    expect(screen.getByRole('button', { name: 'Close' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await act(async () => router.back());
    expect(screen).toHavePathname('/trips/new');

    await act(async () => {
      await jest.advanceTimersByTimeAsync(CREATE_TRIP_DEADLINE_MS - 100);
    });
    expect(screen.getByRole('button', { name: 'Close' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.queryByText(/We couldn't confirm the trip was created/)).toBeNull();

    // The deadline passes: the usual uncertain-outcome banner, no navigation, nothing re-sent.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(200);
    });
    expect(await screen.findByText(/We couldn't confirm the trip was created/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View My Trips' })).toBeTruthy();
    expect(screen).toHavePathname('/trips/new');
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(sessionMock).toHaveBeenCalledTimes(1);

    // The dialog can be left again, and My Trips is marked to be read again.
    expect(screen.getByRole('button', { name: 'Close' }).props.accessibilityState).toMatchObject({
      disabled: false,
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await discard();
    expect(screen).toHavePathname('/');
  });
});
