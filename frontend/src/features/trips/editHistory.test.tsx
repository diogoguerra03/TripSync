import { QueryClientProvider } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  act,
  cleanup,
  fireEvent,
  renderRouter,
  screen,
  waitFor,
  within,
} from 'expo-router/testing-library';
import { Dimensions, Text } from 'react-native';

import { ApiError } from '@/api/client';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { getTrip, listTrips, updateTrip, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import MyTrips from '@/app/(tabs)/index';
import TabsLayout from '@/app/(tabs)/_layout';
import NotFound from '@/app/+not-found';
import TripEdit from '@/app/(tabs)/trips/[id]/edit';
import TripInvite from '@/app/(tabs)/trips/[id]/invite';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { chooseAction } from '@/features/trips/menuActions.testkit';

/**
 * The Edit dialog left by something other than its own buttons or the (locked) tab bar, in the real
 * tab layout. Expo Router (SDK 58) already refuses browser history that would remove a guarded
 * route; what reaches the tab navigator is an action the app dispatches itself (a Link,
 * router.navigate): it cannot be stopped and switches tab. A dialog with unsaved input or a running
 * save must then never be left hidden behind the other screen.
 *
 * The tab navigator pops a clean dialog's route on blur once its (native-driver) animation ends;
 * that animation never ends under Jest, so the pop itself is checked in a real browser, not here.
 */

let mockStatus: 'signedIn' | 'signedOut' = 'signedIn';
const mockSubscribers = new Set<() => void>();
function setStatus(next: 'signedIn' | 'signedOut') {
  mockStatus = next;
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
      return { status, user: status === 'signedIn' ? { id: 'user-1' } : null };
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
jest.mock('@/api/useApiHealth', () => ({
  useApiHealth: () => ({ status: 'online', recheck: jest.fn() }),
}));
// The collaboration section of the details page has nothing to show here (see collaboration.test).
// My Trips also shows the pending-invitations card; here the inbox is always empty.
jest.mock('@/api/invitations', () => ({ listMyInvitations: async () => [] }));
jest.mock('@/api/collaboration', () => ({
  listMembers: jest.fn(async () => []),
  listInvitations: jest.fn(async () => []),
}));
jest.mock('@/api/trips', () => ({
  listTrips: jest.fn(),
  getTrip: jest.fn(),
  updateTrip: jest.fn(),
  deleteTrip: jest.fn(),
  createTrip: jest.fn(),
}));

const trip: TripDto = {
  id: 'old',
  name: 'Old souks',
  destinationCity: 'Marrakech',
  destinationCountry: 'MA',
  startDate: '2020-05-20',
  endDate: '2020-05-27',
  description: null,
  ownerId: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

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
  _layout: { default: Root, unstable_settings },
  '(auth)/_layout': () => {
    const { Slot } = jest.requireActual('expo-router');
    return <Slot />;
  },
  '(auth)/login': () => <Text>login</Text>,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': MyTrips,
  '(tabs)/profile': () => <Text>profile</Text>,
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/edit': TripEdit,
  '(tabs)/trips/[id]/invite': TripInvite,
  // A screen of the root stack, above the whole tab group (as an invitation link opens).
  'invitations/[id]': () => <Text>invitation</Text>,
  // A URL the auth guard makes unavailable (the trip after sign-out) is redirected from here.
  '+not-found': NotFound,
};

const behind = { includeHiddenElements: true };
const go = (url: string) => act(async () => router.navigate(url as never));
const settle = () =>
  act(async () => {
    jest.advanceTimersByTime(600);
  });
const verified = () =>
  waitFor(() => expect(screen.queryByText(/Checking for the latest version/)).toBeNull());
const nameInputs = () => screen.queryAllByLabelText('Trip name', behind);
/**
 * An item of the navigation around the page: the top bar's Profile, or on a phone, inside a trip,
 * an item of the trip's own bar (the main bar is not shown there).
 */
const navItem = (where: 'trip' | 'main') => {
  const phoneTrip = Dimensions.get('window').width < 768 && where === 'trip';
  const nav = screen.getByLabelText(phoneTrip ? 'Trip sections' : 'Main navigation', behind);
  return within(nav).getByLabelText(phoneTrip ? 'Itinerary' : 'Profile', behind);
};

beforeEach(() => {
  mockStatus = 'signedIn';
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  [listTrips, getTrip, updateTrip].forEach((mock) => (mock as jest.Mock).mockReset());
  (listTrips as jest.Mock).mockResolvedValue([trip]);
  (getTrip as jest.Mock).mockResolvedValue(trip);
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
  Dimensions.set({ window: { width: 750, height: 900, scale: 1, fontScale: 1 } });
});

async function openEdit(text?: string) {
  await renderRouter(routes, { initialUrl: '/trips/old' });
  await screen.findByRole('button', { name: 'Trip actions' });
  await chooseAction('Edit trip');
  const input = await screen.findByLabelText('Trip name');
  if (text !== undefined) await fireEvent.changeText(input, text);
  await verified();
}

/** The dialog is the one thing on screen: one form, visible to assistive technology, typing intact. */
function expectDialogInFront(value: string) {
  expect(screen).toHavePathname('/trips/old/edit');
  expect(nameInputs()).toHaveLength(1);
  expect(screen.getByLabelText('Trip name').props.value).toBe(value);
  expect(screen.queryByText('Discard changes?')).toBeNull();
}

describe.each([
  ['wide (top bar)', 1280],
  ['narrow (floating bar)', 390],
])('a dialog with something to protect, left by a link or navigate(), %s', (_name, width) => {
  beforeEach(() => Dimensions.set({ window: { width, height: 900, scale: 1, fontScale: 1 } }));

  it('dirty: the dialog comes back to the front and asks; Keep editing keeps the typed text', async () => {
    await openEdit('Dirty name');
    await go('/profile');
    expect(await screen.findByText('Discard changes?')).toBeTruthy();
    expect(screen).toHavePathname('/trips/old/edit'); // not over Profile
    expect(screen.queryByText('profile')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Keep editing' }));
    await settle();
    expectDialogInFront('Dirty name');
    expect(navItem('trip').props.accessibilityState?.disabled).toBe(true);
    expect(updateTrip).not.toHaveBeenCalled();
  });

  it('dirty: Discard changes closes the dialog and completes the navigation', async () => {
    await openEdit('Dirty name');
    await go('/profile');
    await fireEvent.press(await screen.findByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(screen).toHavePathname('/profile'));
    await settle();
    expect(screen.getByText('profile')).toBeTruthy();
    expect(screen.queryByText('Discard changes?')).toBeNull();
    expect(navItem('main').props.accessibilityState?.disabled).not.toBe(true);
    await go('/trips/old');
    expect(await screen.findByRole('header', { name: 'Old souks' })).toBeTruthy();
  });

  it('dirty: a link in the page behind (breadcrumb to My Trips) is handled the same way', async () => {
    await openEdit('Dirty name');
    const crumb = screen
      .getAllByLabelText('My Trips', behind)
      .find((e) => e.props.accessibilityHint);
    await fireEvent.press(crumb!);
    await fireEvent.press(await screen.findByRole('button', { name: 'Keep editing' }));
    await settle();
    expectDialogInFront('Dirty name');

    await go('/');
    await fireEvent.press(await screen.findByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(screen).toHavePathname('/'));
    await settle();
  });

  it('dirty: it can be left again after Keep editing, and asks again each time', async () => {
    await openEdit('Dirty name');
    for (let i = 0; i < 2; i++) {
      await go('/profile');
      await fireEvent.press(await screen.findByRole('button', { name: 'Keep editing' }));
      await settle();
      expectDialogInFront('Dirty name');
    }
  });

  it('saving: it stays in front without a question, the save runs once, then the page shows', async () => {
    let finish!: (value: TripDto) => void;
    (updateTrip as jest.Mock).mockReturnValue(new Promise<TripDto>((r) => (finish = r)));
    await openEdit('Saved name');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateTrip).toHaveBeenCalledTimes(1));
    await go('/profile');
    await settle();
    expect(screen.queryByText('Discard changes?')).toBeNull();
    expect(screen).toHavePathname('/trips/old/edit');
    expect(nameInputs()).toHaveLength(1);
    await act(async () => finish({ ...trip, name: 'Saved name' }));
    expect(await screen.findByText('Trip updated')).toBeTruthy();
    expect(screen).toHavePathname('/trips/old');
    await settle();
    expect(nameInputs()).toHaveLength(0);
    expect(updateTrip).toHaveBeenCalledTimes(1);
  });

  it('saving that fails after the dialog was left keeps the dialog and the text in front', async () => {
    let fail!: (e: unknown) => void;
    (updateTrip as jest.Mock).mockReturnValue(new Promise((_, reject) => (fail = reject)));
    await openEdit('Saved name');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateTrip).toHaveBeenCalledTimes(1));
    await go('/profile');
    await act(async () => fail(new ApiError('http', 422, 'x')));
    await settle();
    expect(screen).toHavePathname('/trips/old/edit');
    expect(screen.getByLabelText('Trip name').props.value).toBe('Saved name');
    expect(updateTrip).toHaveBeenCalledTimes(1);
  });

  it('clean: it is simply closed (nothing to ask), and the trip opens on its page later', async () => {
    await openEdit();
    await go('/profile');
    await settle();
    expect(screen).toHavePathname('/profile');
    expect(screen.queryByText('Discard changes?')).toBeNull();
    await go('/trips/old');
    expect(await screen.findByRole('header', { name: 'Old souks' })).toBeTruthy();
  });

  it('signing out while dirty removes everything without asking and without coming back', async () => {
    await openEdit('Dirty name');
    await act(async () => setStatus('signedOut'));
    await settle();
    expect(await screen.findByText('login')).toBeTruthy();
    expect(screen).toHavePathname('/login');
    expect(screen.queryByText('Discard changes?')).toBeNull();
    await settle();
    expect(screen).toHavePathname('/login');
  });

  it('signing out during a save removes everything and nothing comes back', async () => {
    (updateTrip as jest.Mock).mockReturnValue(new Promise(() => {}));
    await openEdit('Saved name');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateTrip).toHaveBeenCalledTimes(1));
    await act(async () => setStatus('signedOut'));
    await settle();
    expect(screen).toHavePathname('/login');
  });
});

describe('closing a clean dialog that was left behind', () => {
  it('is not done when the whole tab group is covered (a root screen above it), only when the tabs move', async () => {
    await openEdit();
    await settle(); // motion ready: transitions on
    await go('/invitations/inv1');
    expect(await screen.findByText('invitation')).toBeTruthy();
    await settle(); // longer than the check after a blur
    await act(async () => router.back());
    await settle();
    // The trip is where it was: its dialog is still open.
    expect(screen).toHavePathname('/trips/old/edit');
    expect(nameInputs()).toHaveLength(1);
  });

  it('is done when the tabs leave the trip, even after a transition cut short', async () => {
    await openEdit();
    await settle();
    await go('/profile');
    await go('/'); // before the first transition has finished
    await settle();
    await go('/trips/old');
    expect(await screen.findByRole('header', { name: 'Old souks' })).toBeTruthy();
    expect(screen).toHavePathname('/trips/old');
    expect(nameInputs()).toHaveLength(0);
  });
});
