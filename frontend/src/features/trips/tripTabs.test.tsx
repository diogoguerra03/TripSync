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
import { createQueryClient, clearQueryClient } from '@/api/queryClient';
import { deleteTrip, getTrip, listTrips, updateTrip, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import MyTrips from '@/app/(tabs)/index';
import TabsLayout from '@/app/(tabs)/_layout';
import TripEdit from '@/app/(tabs)/trips/[id]/edit';
import TripInvite from '@/app/(tabs)/trips/[id]/invite';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { chooseAction, offersAction } from '@/features/trips/menuActions.testkit';

/**
 * The same routes as the app, with the REAL tab layout and tab bar (not a Slot): trip pages are a
 * hidden tab of the (tabs) group, so the sidebar / bottom bar must stay around them, must not grow
 * an item for them, and must keep My Trips as the active item.
 */

jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'user-1' } }),
}));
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
  '(auth)/_layout': () => null,
  '(auth)/login': () => <Text>login</Text>,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': MyTrips,
  '(tabs)/profile': () => <Text>profile</Text>,
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/edit': TripEdit,
  '(tabs)/trips/[id]/invite': TripInvite,
};

function setWidth(width: number) {
  Dimensions.set({ window: { width, height: 900, scale: 1, fontScale: 1 } });
}

beforeEach(() => {
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  (listTrips as jest.Mock).mockResolvedValue([trip]);
  (getTrip as jest.Mock).mockResolvedValue(trip);
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
  setWidth(750);
});

describe.each([
  ['wide (sidebar)', 1280],
  ['narrow (bottom bar)', 390],
])('trip pages in the real tab layout, %s', (_name, width) => {
  beforeEach(() => setWidth(width));

  it('keeps the navigation around the details, with only the real tabs and My Trips active', async () => {
    await renderRouter(routes, { initialUrl: '/trips/old' });
    expect(await screen.findByRole('header', { name: 'Old souks' })).toBeTruthy();
    const nav = screen.getByLabelText('Main navigation');
    expect(nav).toBeTruthy();
    const links = screen.getAllByRole('link');
    const tabs = links.filter((l) => ['My Trips', 'Profile'].includes(l.props.accessibilityLabel));
    // "My Trips" also appears as the breadcrumb link: one in the bar, one in the page.
    expect(tabs.filter((l) => l.props.accessibilityLabel === 'Profile')).toHaveLength(1);
    expect(screen.queryByLabelText('trips/[id]')).toBeNull();
    const active = tabs.filter((l) => l.props['aria-current'] === 'page');
    expect(active).toHaveLength(1);
    expect(active[0].props.accessibilityLabel).toBe('My Trips');
  });

  it('a direct visit to the edit dialog has the navigation and the details around it', async () => {
    await renderRouter(routes, { initialUrl: '/trips/old/edit' });
    expect(await screen.findByLabelText('Trip name')).toBeTruthy();
    expect(screen).toHavePathname('/trips/old/edit');
    expect(screen.getByLabelText('Main navigation', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByLabelText('Trip summary', { includeHiddenElements: true })).toBeTruthy();
  });

  it('Profile in the bar still works from a trip page, and My Trips goes back to the list', async () => {
    await renderRouter(routes, { initialUrl: '/trips/old' });
    await screen.findByRole('header', { name: 'Old souks' });
    await fireEvent.press(screen.getByLabelText('Profile'));
    await waitFor(() => expect(screen).toHavePathname('/profile'));
  });

  it('after a card is opened, the breadcrumb leads back to My Trips', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
    expect(screen).toHavePathname('/trips/old');
    expect(await screen.findByRole('header', { name: 'Old souks' })).toBeTruthy();
    const crumb = screen.getAllByLabelText('My Trips').find((e) => e.props.accessibilityHint);
    expect(crumb).toBeTruthy();
    await fireEvent.press(crumb!);
    await waitFor(() => expect(screen).toHavePathname('/'));
  });

  it('Edit opens the dialog and saving returns to the same trip page', async () => {
    (updateTrip as jest.Mock).mockResolvedValue({ ...trip, name: 'Renamed' });
    await renderRouter(routes, { initialUrl: '/trips/old' });
    await screen.findByRole('button', { name: 'Trip actions' });
    await chooseAction('Edit trip');
    await fireEvent.changeText(await screen.findByLabelText('Trip name'), 'Renamed');
    await waitFor(() => expect(screen.queryByText(/Checking for the latest version/)).toBeNull());
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Trip updated')).toBeTruthy();
    expect(screen).toHavePathname('/trips/old');
    expect(await screen.findByRole('header', { name: 'Renamed' })).toBeTruthy();
    expect(screen.getByLabelText('Main navigation')).toBeTruthy();
  });

  it('deleting a trip leads to My Trips with the navigation still in place', async () => {
    (deleteTrip as jest.Mock).mockResolvedValue(undefined);
    await renderRouter(routes, { initialUrl: '/trips/old' });
    await screen.findByRole('button', { name: 'Trip actions' });
    await chooseAction('Delete trip');
    const dialog = within(await screen.findByTestId('alert-dialog'));
    await fireEvent.press(dialog.getByRole('button', { name: 'Delete trip' }));
    expect(await screen.findByText('Trip deleted')).toBeTruthy();
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(screen.getByLabelText('Main navigation')).toBeTruthy();
    expect(await screen.findByRole('header', { name: 'My Trips' })).toBeTruthy();
  });
});

/**
 * What only the real tab navigator shows: the trip's page stays mounted when another tab is shown
 * (a persistent hidden tab), and the Edit dialog is a blocking dialog for the tab bar.
 */
describe.each([
  ['wide (sidebar)', 1280],
  ['narrow (bottom bar)', 390],
])('persistent trip tab, %s', (_name, width) => {
  beforeEach(() => setWidth(width));

  const behind = { includeHiddenElements: true };
  const navItem = (label: string) =>
    within(screen.getByLabelText('Main navigation', behind)).getByLabelText(label, behind);
  const http = (status: number) => new ApiError('http', status, 'x');
  const net = () => new ApiError('network', 0, 'x');
  const go = (url: string) => act(async () => router.navigate(url as never));
  const verified = () =>
    waitFor(() => expect(screen.queryByText(/Checking for the latest version/)).toBeNull());

  /** Server side of the mocks: GET answers from here, so a revisit sees what really holds. */
  let server: TripDto[] = [];
  beforeEach(() => {
    [listTrips, getTrip, updateTrip, deleteTrip].forEach((mock) => (mock as jest.Mock).mockReset());
    server = [trip, { ...trip, id: 'other', name: 'Other trip' }];
    (listTrips as jest.Mock).mockImplementation(async () => server);
    (getTrip as jest.Mock).mockImplementation(async (id: string) => {
      const found = server.find((t) => t.id === id);
      if (!found) throw http(404);
      return found;
    });
  });

  async function confirmDelete() {
    await screen.findByRole('button', { name: 'Trip actions' });
    await chooseAction('Delete trip');
    const dialog = within(await screen.findByTestId('alert-dialog'));
    await fireEvent.press(dialog.getByRole('button', { name: 'Delete trip' }));
  }

  describe('deleting and coming back', () => {
    it('browser Back to a deleted trip is not stuck: it asks the server and says not found', async () => {
      (deleteTrip as jest.Mock).mockImplementation(async () => {
        server = server.filter((t) => t.id !== 'old');
      });
      await renderRouter(routes, { initialUrl: '/' });
      await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
      await confirmDelete();
      expect(await screen.findByText('Trip deleted')).toBeTruthy();
      await waitFor(() => expect(screen).toHavePathname('/'));

      // The browser's Back goes to the same URL again.
      await go('/trips/old');
      expect(screen.queryByText('Leaving this trip')).toBeNull();
      expect(await screen.findByText('Trip not found')).toBeTruthy();
      expect(
        screen.getByText('This trip was not found, or you no longer have access to it.'),
      ).toBeTruthy();
      expect(screen.queryByText(/was deleted|has been deleted/i)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Trip actions' })).toBeNull();
      expect(deleteTrip).toHaveBeenCalledTimes(1);

      // And there is a visible way out.
      await fireEvent.press(screen.getByRole('button', { name: 'Back to My Trips' }));
      await waitFor(() => expect(screen).toHavePathname('/'));
      expect(await screen.findByText('Other trip')).toBeTruthy();
      expect(screen.queryByLabelText(/^Old souks\./)).toBeNull();
    });

    it('while the deleted trip stays hidden nothing asks the server about it', async () => {
      (deleteTrip as jest.Mock).mockImplementation(async () => {
        server = server.filter((t) => t.id !== 'old');
      });
      await renderRouter(routes, { initialUrl: '/' });
      await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
      (getTrip as jest.Mock).mockClear();
      await confirmDelete();
      await waitFor(() => expect(screen).toHavePathname('/'));
      // The router's test renderer runs on fake timers: let some time pass.
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(getTrip).not.toHaveBeenCalled();
    });

    it('a 404 on the delete itself leaves a page that also recovers on a revisit', async () => {
      (deleteTrip as jest.Mock).mockImplementation(async () => {
        server = server.filter((t) => t.id !== 'old');
        throw http(404);
      });
      await renderRouter(routes, { initialUrl: '/trips/old' });
      await confirmDelete();
      expect(await screen.findByText('Trip no longer accessible')).toBeTruthy();
      await waitFor(() => expect(screen).toHavePathname('/'));
      await go('/trips/old');
      expect(await screen.findByText('Trip not found')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Back to My Trips' })).toBeTruthy();
    });
  });

  describe('leaving and returning', () => {
    it('the same trip can be left and opened again, and shows the current data', async () => {
      await renderRouter(routes, { initialUrl: '/trips/old' });
      expect(await screen.findByRole('header', { name: 'Old souks' })).toBeTruthy();
      await go('/profile');
      expect(screen).toHavePathname('/profile');
      server = server.map((t) => (t.id === 'old' ? { ...t, name: 'Renamed elsewhere' } : t));
      client.setQueryDefaults(['trips'], { staleTime: 0 });
      await go('/trips/old');
      expect(await screen.findByRole('header', { name: 'Renamed elsewhere' })).toBeTruthy();
      expect(screen.queryByText('Loading trip')).toBeNull();
    });

    it('a 404 after a query that had succeeded replaces the content with not found', async () => {
      await renderRouter(routes, { initialUrl: '/trips/old' });
      expect(await screen.findByRole('header', { name: 'Old souks' })).toBeTruthy();
      await go('/profile');
      server = server.filter((t) => t.id !== 'old'); // gone for this account meanwhile
      client.setQueryDefaults(['trips'], { staleTime: 0 });
      await go('/trips/old');
      expect(await screen.findByText('Trip not found')).toBeTruthy();
      expect(screen.queryByText('Marrakech, Morocco')).toBeNull();
      // The list does not keep offering it either.
      expect(
        (client.getQueryData(['trips', 'user-1', 'list']) as TripDto[] | undefined)?.map(
          (t) => t.id,
        ) ?? [],
      ).not.toContain('old');
    });

    it('opening another trip and coming back keeps working (no leftover state)', async () => {
      await renderRouter(routes, { initialUrl: '/trips/old' });
      await screen.findByRole('header', { name: 'Old souks' });
      await go('/trips/other');
      expect(await screen.findByRole('header', { name: 'Other trip' })).toBeTruthy();
      await go('/trips/old');
      expect(await screen.findByRole('header', { name: 'Old souks' })).toBeTruthy();
    });

    it('an error offers both Try again and Back to My Trips', async () => {
      (getTrip as jest.Mock).mockRejectedValue(net());
      await renderRouter(routes, { initialUrl: '/trips/old' });
      expect(await screen.findByText('Could not load this trip')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Back to My Trips' }));
      await waitFor(() => expect(screen).toHavePathname('/'));
    });
  });

  describe('the Edit dialog blocks the tab bar', () => {
    async function openEdit() {
      await renderRouter(routes, { initialUrl: '/trips/old' });
      await screen.findByRole('button', { name: 'Trip actions' });
      await chooseAction('Edit trip');
      await fireEvent.changeText(await screen.findByLabelText('Trip name'), 'Dirty name');
      await verified();
    }
    const isLocked = (label: string) => navItem(label).props.accessibilityState?.disabled === true;

    it('a dirty dialog cannot be left through the tab bar: nothing switches, nothing is asked', async () => {
      await openEdit();
      expect(isLocked('Profile')).toBe(true);
      expect(isLocked('My Trips')).toBe(true);
      await fireEvent.press(navItem('Profile'));
      await fireEvent.press(navItem('My Trips'));
      expect(screen).toHavePathname('/trips/old/edit');
      expect(screen.queryByText('Discard changes?')).toBeNull();
      expect((await screen.findByLabelText('Trip name')).props.value).toBe('Dirty name');
    });

    it('a saving dialog cannot be left through the tab bar, and the save still completes in place', async () => {
      let finish!: (value: TripDto) => void;
      (updateTrip as jest.Mock).mockReturnValue(new Promise<TripDto>((r) => (finish = r)));
      await openEdit();
      await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(updateTrip).toHaveBeenCalledTimes(1));
      await fireEvent.press(navItem('Profile'));
      expect(screen).toHavePathname('/trips/old/edit');
      await act(async () => finish({ ...trip, name: 'Dirty name' }));
      expect(await screen.findByText('Trip updated')).toBeTruthy();
      expect(screen).toHavePathname('/trips/old');
      expect(screen.queryByLabelText('Trip name')).toBeNull();
      expect(updateTrip).toHaveBeenCalledTimes(1);
    });

    it('the bar works again once the dialog is closed', async () => {
      await renderRouter(routes, { initialUrl: '/trips/old' });
      await screen.findByRole('button', { name: 'Trip actions' });
      await chooseAction('Edit trip');
      await screen.findByLabelText('Trip name');
      expect(isLocked('Profile')).toBe(true);
      await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen).toHavePathname('/trips/old'));
      await waitFor(() => expect(isLocked('Profile')).toBe(false));
      await fireEvent.press(navItem('Profile'));
      await waitFor(() => expect(screen).toHavePathname('/profile'));
    });

    it('a dirty dialog still asks before Close, and Discard releases the bar', async () => {
      await openEdit();
      await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
      await fireEvent.press(await screen.findByRole('button', { name: 'Discard changes' }));
      await waitFor(() => expect(screen).toHavePathname('/trips/old'));
      await waitFor(() => expect(isLocked('Profile')).toBe(false));
    });

    it('a save that finishes after the dialog lost focus does not leave it hidden in the stack', async () => {
      let finish!: (value: TripDto) => void;
      (updateTrip as jest.Mock).mockReturnValue(new Promise<TripDto>((r) => (finish = r)));
      await openEdit();
      await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(updateTrip).toHaveBeenCalledTimes(1));
      // Something other than the tab bar (history, a link) takes the user to another tab.
      await go('/profile');
      await act(async () => finish({ ...trip, name: 'Dirty name' }));
      await go('/trips/old');
      expect(screen).toHavePathname('/trips/old');
      expect(await screen.findByRole('header', { name: 'Dirty name' })).toBeTruthy();
      expect(screen.queryByLabelText('Trip name')).toBeNull();
      expect(isLocked('Profile')).toBe(false);
    });
  });

  describe('an uncertain delete is not lost when the user is elsewhere', () => {
    it('keeps the verification state for the trip page and says so with a toast', async () => {
      let fail!: (e: unknown) => void;
      (deleteTrip as jest.Mock).mockReturnValue(new Promise((_, reject) => (fail = reject)));
      await renderRouter(routes, { initialUrl: '/trips/old' });
      await confirmDelete();
      await screen.findByText('Deleting this trip...');
      // The user switches tabs while the request runs.
      await go('/profile');
      (getTrip as jest.Mock).mockRejectedValue(net()); // and the check cannot get through either
      await act(async () => fail(net()));
      expect(await screen.findByText('Delete not confirmed')).toBeTruthy();
      expect(screen).toHavePathname('/profile'); // nobody is dragged back

      // Back on the trip: the state is still there, with the GET-only way forward.
      await go('/trips/old');
      expect(
        (await screen.findAllByText(/We couldn't confirm whether the trip was deleted/)).length,
      ).toBeGreaterThan(0);
      expect(await offersAction('Edit trip')).toBe(true);
      expect(await offersAction('Delete trip')).toBe(false);
      // The page shows the state now, so the reminder toast is taken down (the page stays mounted).
      await waitFor(() => expect(screen.queryByText('Delete not confirmed')).toBeNull());
      (getTrip as jest.Mock).mockResolvedValue(trip);
      await fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
      expect(await screen.findByText(/still accessible right now/)).toBeTruthy();
      expect(deleteTrip).toHaveBeenCalledTimes(1); // never a second DELETE
    });

    it('survives opening another trip and coming back, with a toast when the result came in elsewhere', async () => {
      let fail!: (e: unknown) => void;
      (deleteTrip as jest.Mock).mockReturnValue(new Promise((_, reject) => (fail = reject)));
      await renderRouter(routes, { initialUrl: '/trips/old' });
      await confirmDelete();
      await screen.findByText('Deleting this trip...');
      await go('/trips/other'); // another trip: this page is replaced
      await screen.findByRole('header', { name: 'Other trip' });
      await act(async () => fail(new ApiError('timeout', 0, 'x')));
      expect(await screen.findByText('Trip still accessible')).toBeTruthy();
      await go('/trips/old');
      expect(await screen.findByRole('button', { name: 'Keep using this trip' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
      expect(deleteTrip).toHaveBeenCalledTimes(1);
    });
  });
});
