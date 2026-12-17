import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  renderRouter,
  screen,
  waitFor,
  within,
} from 'expo-router/testing-library';
import { router } from 'expo-router';
import { Text } from 'react-native';

import { ApiError } from '@/api/client';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { deleteTrip, getTrip, listTrips, updateTrip, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import MyTrips from '@/app/(tabs)/index';
import TripEdit from '@/app/(tabs)/trips/[id]/edit';
import TripInvite from '@/app/(tabs)/trips/[id]/invite';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import NotFound from '@/app/+not-found';
import NewTrip from '@/app/trips/new';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';

import { tripKeys } from './useTrips';
import { actionTrigger, chooseAction, offersAction } from '@/features/trips/menuActions.testkit';

/**
 * Real expo-router with the app's real root navigator, the trip stack (details + Edit dialog) and
 * screens. Only the network (api/trips), the session (AuthProvider) and the tab navigator (a plain
 * Slot) are stand-ins.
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
// The collaboration section of the details page has nothing to show here (see collaboration.test).
// My Trips also shows the pending-invitations card; here the inbox is always empty.
jest.mock('@/api/invitations', () => ({ listMyInvitations: async () => [] }));
jest.mock('@/api/collaboration', () => ({
  listMembers: jest.fn(async () => []),
  listInvitations: jest.fn(async () => []),
}));
jest.mock('@/api/trips', () => ({
  listTrips: jest.fn(),
  createTrip: jest.fn(),
  getTrip: jest.fn(),
  updateTrip: jest.fn(),
  deleteTrip: jest.fn(),
}));

const listMock = listTrips as jest.Mock;
const getMock = getTrip as jest.Mock;
const updateMock = updateTrip as jest.Mock;
const deleteMock = deleteTrip as jest.Mock;

// Dates far from any clock: 2020 is always past, 2099 always upcoming.
const base: TripDto = {
  id: 'old',
  name: 'Old souks',
  destinationCity: 'Marrakech',
  destinationCountry: 'MA',
  startDate: '2020-05-20',
  endDate: '2020-05-27',
  description: 'Mint tea and spices.',
  ownerId: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};
const other: TripDto = {
  ...base,
  id: 'lisbon',
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2099-03-12',
  endDate: '2099-03-18',
  description: null,
};

const http = (status: number, fieldErrors: { field: string; message: string }[] = []) =>
  new ApiError('http', status, 'x', { fieldErrors });
const net = () => new ApiError('network', 0, 'x');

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
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/edit': TripEdit,
  '(tabs)/trips/[id]/invite': TripInvite,
  'trips/new': NewTrip,
  '+not-found': NotFound,
};

/** The page under a dialog is mounted but hidden from assistive technology. */
const behind = { includeHiddenElements: true };

/** What the server holds: every read comes from here, so refetches never bring back old data. */
let server: TripDto[] = [];
const changeOnServer = (id: string, patch: Partial<TripDto>) => {
  server = server.map((t) => (t.id === id ? { ...t, ...patch } : t));
  return server.find((t) => t.id === id) as TripDto;
};
const removeFromServer = (id: string) => {
  server = server.filter((t) => t.id !== id);
};

beforeEach(() => {
  // Not resetAllMocks: that would also empty the safe-area mock.
  [listMock, getMock, updateMock, deleteMock].forEach((mock) => mock.mockReset());
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  setStatus('signedIn');
  mockUserId = 'user-1';
  server = [base, other];
  listMock.mockImplementation(async () => server);
  getMock.mockImplementation(async (id: string) => {
    const found = server.find((t) => t.id === id);
    if (!found) throw http(404);
    return found;
  });
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
});

const field = (label: string) => screen.getByLabelText(label);

describe('routing', () => {
  it.each(['/trips/old', '/trips/old/edit'])(
    'a signed-out deep link to %s ends on the Sign in screen',
    async (url) => {
      setStatus('signedOut');
      await renderRouter(routes, { initialUrl: url });
      expect(screen.getByText('screen:login')).toBeTruthy();
      expect(screen).toHavePathname('/login');
      expect(getMock).not.toHaveBeenCalled();
    },
  );

  it('opening a trip card from My Trips shows its details without asking the server again', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(
      await screen.findByLabelText(/^Old souks\. Marrakech, Morocco\. .* Past\.$/),
    );
    expect(screen).toHavePathname('/trips/old');
    expect(screen.getByRole('header', { name: 'Old souks' })).toBeTruthy();
    // The list was fresh: its copy of the trip is the starting point (no second request).
    expect(getMock).not.toHaveBeenCalled();
  });

  it('the cards are links with a hint', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    const card = await screen.findByLabelText(/^Old souks\./);
    expect(card.props.accessibilityRole).toBe('link');
    expect(card.props.accessibilityHint).toBe('Opens the trip details');
  });

  it('a signed-in direct visit loads the trip with the signed-in user id', async () => {
    await renderRouter(routes, { initialUrl: '/trips/lisbon' });
    expect(await screen.findByRole('header', { name: 'Spring in Lisbon' })).toBeTruthy();
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(getMock).toHaveBeenCalledWith('lisbon', expect.anything(), 'user-1');
  });

  it('a direct visit to the edit dialog has the details behind it', async () => {
    await renderRouter(routes, { initialUrl: '/trips/old/edit' });
    expect(screen).toHavePathname('/trips/old/edit');
    expect(await screen.findByRole('header', { name: 'Edit trip' })).toBeTruthy();
    expect(screen.getByTestId('modal-dialog')).toBeTruthy();
    // Details (title, summary) are mounted below the dialog.
    expect((await screen.findAllByText('Old souks', behind)).length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Trip summary', behind)).toBeTruthy();
    expect(screen.getByText('Mint tea and spices.', behind)).toBeTruthy();
  });

  it('closing a directly opened edit dialog shows the details', async () => {
    await renderRouter(routes, { initialUrl: '/trips/old/edit' });
    await screen.findByLabelText('Trip name');
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen).toHavePathname('/trips/old');
    expect(screen.getByLabelText('Trip summary')).toBeTruthy();
    expect(screen.queryByLabelText('Trip name')).toBeNull();
  });
});

describe('details states', () => {
  it('shows the content: destination, dates, duration, status, description', async () => {
    await renderRouter(routes, { initialUrl: '/trips/old' });
    await screen.findByRole('header', { name: 'Old souks' });
    expect(screen.getAllByText('Marrakech, Morocco').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^20 May - 27 May 2020/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/8 days · 7 nights$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Past').length).toBeGreaterThan(0);
    expect(screen.getByText('Mint tea and spices.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'My Trips' })).toBeTruthy();
  });

  it('does not mark a future trip: upcoming is the default state', async () => {
    await renderRouter(routes, { initialUrl: '/trips/lisbon' });
    await screen.findByRole('header', { name: 'Spring in Lisbon' });
    expect(screen.queryByText('Upcoming')).toBeNull();
  });

  it('shows a loading state first', async () => {
    getMock.mockReturnValue(new Promise(() => {}));
    await renderRouter(routes, { initialUrl: '/trips/old' });
    expect(screen.getByText('Loading trip')).toBeTruthy();
  });

  it.each([404, 400])(
    'a %i says the trip was not found or is not accessible, never that it was deleted',
    async (status) => {
      getMock.mockRejectedValue(http(status));
      await renderRouter(routes, { initialUrl: '/trips/old' });
      expect(await screen.findByText('Trip not found')).toBeTruthy();
      expect(
        screen.getByText('This trip was not found, or you no longer have access to it.'),
      ).toBeTruthy();
      expect(screen.queryByText(/was deleted|has been deleted/i)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Trip actions' })).toBeNull();
    },
  );

  it('"Back to My Trips" goes to My Trips when the page was opened directly', async () => {
    getMock.mockRejectedValue(http(404));
    await renderRouter(routes, { initialUrl: '/trips/old' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Back to My Trips' }));
    expect(screen).toHavePathname('/');
    expect(await screen.findByText('Spring in Lisbon')).toBeTruthy();
  });

  it('an error offers Try again, which loads the trip', async () => {
    getMock.mockRejectedValueOnce(http(500));
    await renderRouter(routes, { initialUrl: '/trips/old' });
    expect(await screen.findByText('Could not load this trip')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('header', { name: 'Old souks' })).toBeTruthy();
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('a failed refresh keeps the trip on screen with a banner and Retry', async () => {
    // The list copy is old, so the trip is fetched again as soon as the page opens.
    client.setQueryData(tripKeys.list('user-1'), [base], { updatedAt: Date.now() - 120_000 });
    getMock.mockRejectedValue(http(500));
    await renderRouter(routes, { initialUrl: '/trips/old' });
    expect(await screen.findByText(/Showing saved details/)).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Old souks' })).toBeTruthy();
    expect(screen.getByText('Mint tea and spices.')).toBeTruthy();
    getMock.mockResolvedValue({ ...base, name: 'Old souks (updated)' });
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('header', { name: 'Old souks (updated)' })).toBeTruthy();
  });

  it('a failed pull-to-refresh keeps the trip, shows the one existing banner, and recovers', async () => {
    await renderRouter(routes, { initialUrl: '/trips/old' });
    expect(await screen.findByRole('header', { name: 'Old souks' })).toBeTruthy();
    const pull = () =>
      (screen.root!.queryAll((n) => n.type === 'RCTScrollView')[0] ?? screen.root!).props
        .refreshControl.props;
    getMock.mockRejectedValue(http(500));
    await act(async () => pull().onRefresh());
    expect(await screen.findByText(/Showing saved details/)).toBeTruthy();
    expect(screen.getAllByText(/Showing saved details/)).toHaveLength(1);
    expect(screen.getByRole('header', { name: 'Old souks' })).toBeTruthy();
    expect(screen.getByText('Mint tea and spices.')).toBeTruthy();
    getMock.mockResolvedValue({ ...base, name: 'Old souks (fresh)' });
    await act(async () => pull().onRefresh());
    expect(await screen.findByRole('header', { name: 'Old souks (fresh)' })).toBeTruthy();
    expect(screen.queryByText(/Showing saved details/)).toBeNull();
  });

  it('a trip whose refresh says 404 replaces the cached content with not found', async () => {
    client.setQueryData(tripKeys.list('user-1'), [base], { updatedAt: Date.now() - 120_000 });
    getMock.mockRejectedValue(http(404));
    await renderRouter(routes, { initialUrl: '/trips/old' });
    expect(await screen.findByText('Trip not found')).toBeTruthy();
    expect(screen.queryByText('Mint tea and spices.')).toBeNull();
  });

  it('the owner can edit and delete; someone else sees neither (cosmetic only)', async () => {
    await renderRouter(routes, { initialUrl: '/trips/old' });
    await screen.findByRole('header', { name: 'Old souks' });
    expect(await offersAction('Edit trip')).toBe(true);
    expect(await offersAction('Delete trip')).toBe(true);
    expect(await offersAction('Leave trip')).toBe(false);
    expect(screen.getByRole('link', { name: 'Edit description' })).toBeTruthy();
    // The actions are in the header's menu only, not in cards at the bottom of the page.
    expect(screen.queryByText('Delete trip')).toBeNull();
    await cleanup();

    getMock.mockResolvedValue({ ...base, ownerId: 'someone-else' });
    client = createQueryClient({ retryDelay: 0 });
    seedCurrentUsers(client);
    await renderRouter(routes, { initialUrl: '/trips/old' });
    await screen.findByRole('header', { name: 'Old souks' });
    expect(await offersAction('Edit trip')).toBe(false);
    expect(await offersAction('Delete trip')).toBe(false);
    expect(await offersAction('Leave trip')).toBe(true);
    expect(screen.queryByRole('link', { name: 'Edit description' })).toBeNull();
    expect(screen.getByText('Mint tea and spices.')).toBeTruthy();
  });

  it('without a description the owner sees a prompt with a link to edit', async () => {
    await renderRouter(routes, { initialUrl: '/trips/lisbon' });
    await screen.findByRole('header', { name: 'Spring in Lisbon' });
    await fireEvent.press(screen.getByRole('link', { name: 'Add a description' }));
    expect(screen).toHavePathname('/trips/lisbon/edit');
  });

  it('without a description a non-owner sees nothing to read and nothing to edit', async () => {
    getMock.mockResolvedValue({ ...other, ownerId: 'someone-else' });
    await renderRouter(routes, { initialUrl: '/trips/lisbon' });
    await screen.findByRole('header', { name: 'Spring in Lisbon' });
    expect(screen.queryByText('No description yet')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add a description' })).toBeNull();
  });
});

describe('editing', () => {
  /** Opens the dialog from the details page, the way a user does. */
  async function openEdit(id = 'old') {
    await renderRouter(routes, { initialUrl: `/trips/${id}` });
    await screen.findByRole('button', { name: 'Trip actions' });
    await chooseAction('Edit trip');
    await screen.findByLabelText('Trip name');
    await verified();
  }
  /** Saving is off until the trip was read from the server after the dialog opened. */
  async function verified() {
    await waitFor(() => expect(screen.queryByText(/Checking for the latest version/)).toBeNull());
  }
  const save = () => screen.getByRole('button', { name: 'Save changes' });

  it('is a dialog over the details, prefilled from the trip', async () => {
    await openEdit();
    expect(screen).toHavePathname('/trips/old/edit');
    expect(screen.getByRole('header', { name: 'Edit trip' })).toBeTruthy();
    expect(field('Trip name').props.value).toBe('Old souks');
    expect(field('Destination city').props.value).toBe('Marrakech');
    expect(field('Destination country').props.value).toBe('Morocco');
    expect(field('Start date').props.value).toBe('2020-05-20');
    expect(field('End date').props.value).toBe('2020-05-27');
    expect(field('Description (optional)').props.value).toBe('Mint tea and spices.');
    expect(screen.getAllByText('Old souks', behind).length).toBeGreaterThan(0);
  });

  it('Save changes is disabled until something changes, and again when it is changed back', async () => {
    await openEdit();
    expect(save().props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(field('Trip name'), 'Old souks!');
    expect(save().props.accessibilityState.disabled).toBe(false);
    await fireEvent.changeText(field('Trip name'), 'Old souks');
    expect(save().props.accessibilityState.disabled).toBe(true);
  });

  it('sends only the changed field, returns to the details and shows a toast', async () => {
    updateMock.mockImplementation(async () =>
      changeOnServer('old', { name: 'Souks of Marrakech' }),
    );
    await openEdit();
    await fireEvent.changeText(field('Trip name'), 'Souks of Marrakech');
    await fireEvent.press(save());

    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock).toHaveBeenCalledWith(
      'old',
      { name: 'Souks of Marrakech' },
      undefined,
      'user-1',
    );
    expect(await screen.findByText('Trip updated')).toBeTruthy();
    expect(screen).toHavePathname('/trips/old');
    expect(screen.queryByLabelText('Trip name')).toBeNull();
    expect(await screen.findByRole('header', { name: 'Souks of Marrakech' })).toBeTruthy();
    // The caches of this user were updated.
    expect((client.getQueryData(tripKeys.detail('user-1', 'old')) as TripDto).name).toBe(
      'Souks of Marrakech',
    );
  });

  it('also updates the list copy and marks it stale when My Trips was loaded', async () => {
    updateMock.mockImplementation(async () =>
      changeOnServer('old', { name: 'Souks of Marrakech' }),
    );
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
    await screen.findByRole('button', { name: 'Trip actions' });
    await chooseAction('Edit trip');
    await screen.findByLabelText('Trip name');
    await verified();
    await fireEvent.changeText(field('Trip name'), 'Souks of Marrakech');
    await fireEvent.press(save());
    await screen.findByText('Trip updated');
    expect(
      (client.getQueryData(tripKeys.list('user-1')) as TripDto[]).map((t) => t.name),
    ).toContain('Souks of Marrakech');
    // The list is marked stale, so it is read again (a new start date can change the order).
    expect(client.getQueryState(tripKeys.list('user-1'))?.isInvalidated).toBe(true);
  });

  it('sends both dates when only one changed', async () => {
    updateMock.mockImplementation(async () => changeOnServer('old', { startDate: '2020-05-21' }));
    await openEdit();
    await fireEvent.changeText(field('Start date'), '20200521');
    await fireEvent.press(save());
    expect(updateMock).toHaveBeenCalledWith(
      'old',
      { startDate: '2020-05-21', endDate: '2020-05-27' },
      undefined,
      'user-1',
    );
  });

  it('sends description: null when the description is cleared', async () => {
    updateMock.mockImplementation(async () => changeOnServer('old', { description: null }));
    await openEdit();
    await fireEvent.changeText(field('Description (optional)'), '');
    await fireEvent.press(save());
    expect(updateMock).toHaveBeenCalledWith('old', { description: null }, undefined, 'user-1');
  });

  it('a change that is only whitespace sends nothing and just closes', async () => {
    await openEdit();
    await fireEvent.changeText(field('Trip name'), '  Old souks  ');
    await fireEvent.press(save());
    expect(updateMock).not.toHaveBeenCalled();
    await waitFor(() => expect(screen).toHavePathname('/trips/old'));
    expect(screen.queryByLabelText('Trip name')).toBeNull();
  });

  it('a refetch behind the dialog does not reset what is being typed', async () => {
    await openEdit();
    await fireEvent.changeText(field('Trip name'), 'My new title');
    await act(async () => {
      client.setQueryData(tripKeys.detail('user-1', 'old'), { ...base, name: 'Changed elsewhere' });
    });
    expect(field('Trip name').props.value).toBe('My new title');
    expect(save().props.accessibilityState.disabled).toBe(false);
  });

  it('shows server field errors on the fields (a start date conflict on the start date)', async () => {
    updateMock.mockRejectedValue(
      http(400, [{ field: 'startDate', message: 'must not be after endDate' }]),
    );
    await openEdit();
    await fireEvent.changeText(field('Start date'), '20200521');
    await fireEvent.press(save());
    expect(await screen.findByText('Start date must not be after endDate.')).toBeTruthy();
    expect(screen.getByText('Check the highlighted fields and try again.')).toBeTruthy();
    expect(screen).toHavePathname('/trips/old/edit');
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('a 404 on save says the trip is no longer accessible, and closing goes to My Trips', async () => {
    updateMock.mockRejectedValue(http(404));
    await openEdit();
    await fireEvent.changeText(field('Trip name'), 'Renamed');
    await fireEvent.press(save());
    expect(await screen.findByText(/This trip is no longer accessible to you/)).toBeTruthy();
    expect(screen.queryByText(/was deleted/i)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    // The form is still dirty: asks first.
    await fireEvent.press(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(screen).toHavePathname('/');
    expect(await screen.findByText('Spring in Lisbon')).toBeTruthy();
  });

  describe('when the outcome is unknown', () => {
    it.each([
      ['network', net()],
      ['timeout', new ApiError('timeout', 0, 'x')],
      ['5xx', http(503)],
      ['invalid_response', new ApiError('invalid_response', 200, 'x')],
    ])('%s keeps the edits and offers Reload trip, never retrying by itself', async (_n, error) => {
      updateMock.mockRejectedValue(error);
      await openEdit();
      await fireEvent.changeText(field('Trip name'), 'Renamed');
      await fireEvent.press(save());
      expect(await screen.findByText(/We couldn't confirm your changes were saved/)).toBeTruthy();
      expect(field('Trip name').props.value).toBe('Renamed');
      expect(screen.getByRole('button', { name: 'Reload trip' })).toBeTruthy();
      expect(updateMock).toHaveBeenCalledTimes(1);
      expect(screen).toHavePathname('/trips/old/edit');
      // The cached trip was not assumed to be changed.
      expect((client.getQueryData(tripKeys.detail('user-1', 'old')) as TripDto).name).toBe(
        'Old souks',
      );
    });

    async function failFirstSave() {
      updateMock.mockRejectedValue(net());
      await openEdit();
      await fireEvent.changeText(field('Trip name'), 'Renamed');
      await fireEvent.press(save());
      await screen.findByRole('button', { name: 'Reload trip' });
      getMock.mockClear();
    }

    it('Reload trip: the server has the change, so the save counts as done', async () => {
      await failFirstSave();
      changeOnServer('old', { name: 'Renamed' }); // the PATCH did reach the server
      await fireEvent.press(screen.getByRole('button', { name: 'Reload trip' }));
      expect(await screen.findByText('Trip updated')).toBeTruthy();
      expect(screen).toHavePathname('/trips/old');
      expect(getMock).toHaveBeenCalledTimes(1);
      expect(updateMock).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole('header', { name: 'Renamed' })).toBeTruthy();
    });

    it('Reload trip: the server does not have it, so the edits stay and Save works again', async () => {
      await failFirstSave();
      await fireEvent.press(screen.getByRole('button', { name: 'Reload trip' }));
      expect(await screen.findByText(/Those changes are not on the server/)).toBeTruthy();
      expect(field('Trip name').props.value).toBe('Renamed');
      expect(updateMock).toHaveBeenCalledTimes(1);

      updateMock.mockImplementation(async () => changeOnServer('old', { name: 'Renamed' }));
      await fireEvent.press(save());
      await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(2));
      expect(await screen.findByText('Trip updated')).toBeTruthy();
    });

    it('Reload trip that cannot reach the server stays put and can be tried again', async () => {
      await failFirstSave();
      getMock.mockRejectedValue(net());
      await fireEvent.press(screen.getByRole('button', { name: 'Reload trip' }));
      expect(await screen.findByText(/We couldn't reload the trip/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Reload trip' })).toBeTruthy();
      expect(field('Trip name').props.value).toBe('Renamed');
    });

    it('Reload trip that gets a 404 says the trip is no longer accessible', async () => {
      await failFirstSave();
      getMock.mockRejectedValue(http(404));
      await fireEvent.press(screen.getByRole('button', { name: 'Reload trip' }));
      expect(await screen.findByText(/This trip is no longer accessible to you/)).toBeTruthy();
      expect(screen.queryByText(/was deleted/i)).toBeNull();
    });
  });

  describe('unsaved changes', () => {
    it('Close with no changes leaves at once', async () => {
      await openEdit();
      await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
      expect(screen.queryByText('Discard changes?')).toBeNull();
      expect(screen).toHavePathname('/trips/old');
    });

    it('Close and Cancel on a dirty form ask first; Keep editing stays, Discard leaves', async () => {
      await openEdit();
      await fireEvent.changeText(field('Trip name'), 'Changed');
      await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
      expect(await screen.findByText('Discard changes?')).toBeTruthy();
      expect(screen.getByText('Your unsaved changes to this trip will be lost.')).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Keep editing' }));
      expect(screen).toHavePathname('/trips/old/edit');
      expect(field('Trip name').props.value).toBe('Changed');

      await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
      await fireEvent.press(await screen.findByRole('button', { name: 'Discard changes' }));
      expect(screen).toHavePathname('/trips/old');
      expect(updateMock).not.toHaveBeenCalled();
    });

    it('while saving nothing closes the dialog', async () => {
      updateMock.mockReturnValue(new Promise(() => {}));
      await openEdit();
      await fireEvent.changeText(field('Trip name'), 'Changed');
      await fireEvent.press(save());
      await waitFor(() => expect(updateMock).toHaveBeenCalled());
      expect(screen.getByRole('button', { name: 'Close' }).props.accessibilityState.disabled).toBe(
        true,
      );
      await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
      await fireEvent.press(screen.getByTestId('modal-backdrop', behind));
      expect(screen.queryByText('Discard changes?')).toBeNull();
      expect(screen).toHavePathname('/trips/old/edit');
      // A second press of Save does not send a second request.
      await fireEvent.press(save());
      expect(updateMock).toHaveBeenCalledTimes(1);
    });
  });
});

describe('deleting', () => {
  async function openDetails(id = 'old') {
    await renderRouter(routes, { initialUrl: `/trips/${id}` });
    await screen.findByRole('header', { name: id === 'old' ? 'Old souks' : 'Spring in Lisbon' });
  }
  const dialog = () => within(screen.getByTestId('alert-dialog'));
  /** Presses the page's Delete trip, then answers the confirmation. */
  async function deleteAndConfirm() {
    await chooseAction('Delete trip');
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: 'Delete trip' }));
  }

  it('asks first, with a danger confirmation that defaults to the safe choice', async () => {
    await openDetails();
    await chooseAction('Delete trip');
    expect(await screen.findByText('Delete this trip?')).toBeTruthy();
    expect(
      dialog().getByText(/"Old souks" will be permanently deleted\. This cannot be undone\./),
    ).toBeTruthy();
    expect(dialog().getByRole('button', { name: 'Keep trip' })).toBeTruthy();
    expect(dialog().getByRole('button', { name: 'Delete trip' })).toBeTruthy();

    await fireEvent.press(dialog().getByRole('button', { name: 'Keep trip' }));
    expect(deleteMock).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/trips/old');
  });

  it('pressing Delete trip twice opens one question', async () => {
    await openDetails();
    await chooseAction('Delete trip');
    await chooseAction('Delete trip');
    expect(
      await screen.findAllByText('Delete this trip?', { includeHiddenElements: true }),
    ).toHaveLength(1);
  });

  it('a 204 goes to My Trips, removes the trip from the list and says Trip deleted', async () => {
    deleteMock.mockImplementation(async () => removeFromServer('old'));
    await openDetails();
    getMock.mockClear();
    await deleteAndConfirm();

    expect(await screen.findByText('Trip deleted')).toBeTruthy();
    expect(screen).toHavePathname('/');
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(deleteMock).toHaveBeenCalledWith('old', undefined, 'user-1');
    expect(
      (client.getQueryData(tripKeys.list('user-1')) as TripDto[] | undefined)?.map((t) => t.id) ??
        [],
    ).not.toContain('old');
    // The deleted trip's entry is removed, and nothing asked the server about it afterwards.
    await waitFor(() =>
      expect(client.getQueryState(tripKeys.detail('user-1', 'old'))).toBeUndefined(),
    );
    expect(getMock).not.toHaveBeenCalled();
  });

  it('a 404 does not claim a deletion: it says the trip is no longer accessible', async () => {
    deleteMock.mockRejectedValue(http(404));
    await openDetails();
    await deleteAndConfirm();
    expect(await screen.findByText('Trip no longer accessible')).toBeTruthy();
    expect(screen.queryByText('Trip deleted')).toBeNull();
    expect(screen.queryByText(/was deleted|has been deleted/i)).toBeNull();
    expect(screen).toHavePathname('/');
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('a refusal (403) stays on the page with an error and a usable Delete', async () => {
    deleteMock.mockRejectedValue(http(403));
    await openDetails();
    await deleteAndConfirm();
    expect(await screen.findByText('You do not have access to that.')).toBeTruthy();
    expect(screen).toHavePathname('/trips/old');
    // The page's own load, then the role read again after the refusal (it still says owner).
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
    expect(await offersAction('Delete trip')).toBe(true);
  });

  describe('when the outcome is unknown', () => {
    it('a check that finds 404 is reported as inaccessible, not as deleted', async () => {
      deleteMock.mockRejectedValue(net());
      await openDetails();
      getMock.mockClear();
      getMock.mockRejectedValue(http(404));
      await deleteAndConfirm();
      expect(await screen.findByText('Trip no longer accessible')).toBeTruthy();
      expect(screen.queryByText('Trip deleted')).toBeNull();
      expect(screen).toHavePathname('/');
      expect(deleteMock).toHaveBeenCalledTimes(1);
      expect(getMock).toHaveBeenCalledTimes(1);
    });

    it('a check that finds the trip says it is accessible now, never that the delete failed', async () => {
      deleteMock.mockRejectedValue(new ApiError('timeout', 0, 'x'));
      await openDetails();
      getMock.mockClear();
      await deleteAndConfirm();
      expect(await screen.findByText(/This trip is still accessible right now/)).toBeTruthy();
      expect(screen.getByText(/deletion may still be in progress/)).toBeTruthy();
      expect(screen.queryByText(/was not deleted|not deleted|failed/i)).toBeNull();
      expect(screen).toHavePathname('/trips/old');
      expect(deleteMock).toHaveBeenCalledTimes(1);
      expect(getMock).toHaveBeenCalledTimes(1);
      // The way on: check again (GET only) or keep using the trip. No second DELETE is offered.
      expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Keep using this trip' })).toBeTruthy();
      expect(await offersAction('Edit trip')).toBe(true);
      expect(await offersAction('Delete trip')).toBe(false);
    });

    it('Keep using this trip clears the state and brings Delete back, still without a request', async () => {
      deleteMock.mockRejectedValue(new ApiError('timeout', 0, 'x'));
      await openDetails();
      await deleteAndConfirm();
      await fireEvent.press(await screen.findByRole('button', { name: 'Keep using this trip' }));
      await waitFor(() => expect(screen.queryByText(/still accessible right now/)).toBeNull());
      expect(await offersAction('Delete trip')).toBe(true);
      expect(deleteMock).toHaveBeenCalledTimes(1);
    });

    it('when the check fails too: unknown, and Check again repeats only the GET', async () => {
      deleteMock.mockRejectedValue(http(502));
      await openDetails();
      getMock.mockClear();
      getMock.mockRejectedValue(net());
      await deleteAndConfirm();
      expect(
        await screen.findByText(/We couldn't confirm whether the trip was deleted/),
      ).toBeTruthy();
      expect(screen).toHavePathname('/trips/old');
      expect(getMock).toHaveBeenCalledTimes(1);
      // No second DELETE is offered while the state is unknown.
      expect(await offersAction('Edit trip')).toBe(true);
      expect(await offersAction('Delete trip')).toBe(false);

      await fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
      await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
      expect(
        await screen.findByText(/We couldn't confirm whether the trip was deleted/),
      ).toBeTruthy();

      getMock.mockResolvedValue(base);
      await fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
      expect(await screen.findByText(/This trip is still accessible right now/)).toBeTruthy();
      expect(deleteMock).toHaveBeenCalledTimes(1);
      expect(getMock).toHaveBeenCalledTimes(3);
    });

    it('Check again that finds a 404 leaves for My Trips', async () => {
      deleteMock.mockRejectedValue(net());
      await openDetails();
      getMock.mockRejectedValue(net());
      await deleteAndConfirm();
      await screen.findByRole('button', { name: 'Check again' });
      getMock.mockRejectedValue(http(404));
      await fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
      expect(await screen.findByText('Trip no longer accessible')).toBeTruthy();
      expect(screen).toHavePathname('/');
      expect(deleteMock).toHaveBeenCalledTimes(1);
    });
  });

  it('while the DELETE runs the controls are locked and there is one request', async () => {
    deleteMock.mockReturnValue(new Promise(() => {}));
    await openDetails();
    await deleteAndConfirm();
    expect(await screen.findByText('Deleting this trip...')).toBeTruthy();
    // Every trip action is behind the one button.
    const button = actionTrigger('Delete trip');
    expect(button.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    await fireEvent.press(button);
    expect(screen.queryByTestId('menu-modal')).toBeNull();
    expect(screen.queryByTestId('alert-dialog')).toBeNull();
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });
});

describe('the reminder about an uncertain delete', () => {
  const REMINDER = 'Delete not confirmed';
  const go = (url: string) => act(async () => router.navigate(url as never));
  const dialog = () => within(screen.getByTestId('alert-dialog'));
  const gone = (text: string) => waitFor(() => expect(screen.queryByText(text)).toBeNull());

  /** Starts a delete whose answer is lost while the user has already left, so a reminder is shown. */
  async function leaveWithUncertainDelete(check: 'unreachable' | 'accessible' = 'unreachable') {
    let fail!: (error: unknown) => void;
    deleteMock.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    await renderRouter(routes, { initialUrl: '/trips/old' });
    await screen.findByRole('header', { name: 'Old souks' });
    await chooseAction('Delete trip');
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: 'Delete trip' }));
    await screen.findByText('Deleting this trip...');
    await go('/');
    getMock.mockImplementation(async (id: string) => {
      if (check === 'unreachable') throw net();
      return server.find((t) => t.id === id) as TripDto;
    });
    await act(async () => fail(net()));
    return check === 'unreachable' ? REMINDER : 'Trip still accessible';
  }

  it('is one persistent toast, and showing the trip takes it down (the state is on the page)', async () => {
    const title = await leaveWithUncertainDelete();
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.getAllByText(title)).toHaveLength(1);
    await go('/trips/old');
    expect(await screen.findByRole('button', { name: 'Check again' })).toBeTruthy();
    await gone(title);
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('Check again that resolves to still accessible leaves no earlier reminder, and no new one', async () => {
    const title = await leaveWithUncertainDelete();
    await screen.findByText(title);
    await go('/trips/old');
    getMock.mockResolvedValue(base);
    await fireEvent.press(await screen.findByRole('button', { name: 'Check again' }));
    expect(await screen.findByText(/This trip is still accessible right now/)).toBeTruthy();
    await gone(title);
    expect(screen.queryByText('Trip still accessible')).toBeNull(); // the page says it, not a toast
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('Check again that resolves to 404 leaves for My Trips with only the inaccessible notice', async () => {
    const title = await leaveWithUncertainDelete();
    await screen.findByText(title);
    await go('/trips/old');
    getMock.mockRejectedValue(http(404));
    await fireEvent.press(await screen.findByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Trip no longer accessible')).toBeTruthy();
    await gone(title);
    expect(screen).toHavePathname('/');
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('the reminder for a still accessible trip is taken down the same way', async () => {
    const first = await leaveWithUncertainDelete('accessible');
    expect(await screen.findByText(first)).toBeTruthy();
    expect(screen.queryByText(REMINDER)).toBeNull();
    await go('/trips/old');
    await screen.findByRole('button', { name: 'Keep using this trip' });
    await gone(first);
    await go('/');
    expect(screen.queryByText(first)).toBeNull();
    expect(screen.queryByText(REMINDER)).toBeNull();
  });

  it('Keep using this trip clears the state and a later deliberate delete starts clean', async () => {
    const title = await leaveWithUncertainDelete('accessible');
    await screen.findByText(title);
    await go('/trips/old');
    await fireEvent.press(await screen.findByRole('button', { name: 'Keep using this trip' }));
    await gone(title);
    deleteMock.mockResolvedValue(undefined);
    await screen.findByRole('button', { name: 'Trip actions' });
    await chooseAction('Delete trip');
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: 'Delete trip' }));
    expect(await screen.findByText('Trip deleted')).toBeTruthy();
    expect(screen.queryByText(title)).toBeNull();
    expect(deleteMock).toHaveBeenCalledTimes(2);
  });

  it('signing out takes the reminder with the session', async () => {
    const title = await leaveWithUncertainDelete();
    expect(await screen.findByText(title)).toBeTruthy();
    await act(async () => setStatus('signedOut'));
    expect(await screen.findByText('screen:login')).toBeTruthy();
    await gone(title);
    await act(async () => setStatus('signedIn'));
    expect(screen.queryByText(title)).toBeNull();
  });

  it('switching account takes the reminder with the session, and it does not come back', async () => {
    const title = await leaveWithUncertainDelete();
    expect(await screen.findByText(title)).toBeTruthy();
    await act(async () => setUser('user-2'));
    await gone(title);
    await go('/');
    expect(screen.queryByText(title)).toBeNull();
  });
});

const saveButton = () => screen.getByLabelText('Save changes');
const checking = /Checking for the latest version of this trip/;

describe('verifying the trip before saving', () => {
  it('asks the server when the dialog opens even though the cached copy is fresh, and saving waits', async () => {
    let answer!: (trip: TripDto) => void;
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
    await screen.findByRole('button', { name: 'Trip actions' });
    expect(getMock).not.toHaveBeenCalled();
    getMock.mockReturnValue(new Promise<TripDto>((resolve) => (answer = resolve)));
    await chooseAction('Edit trip');
    await screen.findByLabelText('Trip name');

    // The form is there at once, from the cache...
    expect(field('Trip name').props.value).toBe('Old souks');
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));
    expect(getMock).toHaveBeenCalledWith('old', expect.anything(), 'user-1');
    // ...but Save is off until the server has answered.
    expect(screen.getByText(checking)).toBeTruthy();
    await fireEvent.changeText(field('Trip name'), 'Typed early');
    expect(saveButton().props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(saveButton());
    expect(updateMock).not.toHaveBeenCalled();

    await act(async () => answer(base));
    await waitFor(() => expect(saveButton().props.accessibilityState.disabled).toBe(false));
    expect(screen.queryByText(checking)).toBeNull();
    expect(field('Trip name').props.value).toBe('Typed early');
  });

  it('untouched fields follow what the server has; a typed field keeps its text; only that is sent', async () => {
    let answer!: (trip: TripDto) => void;
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
    await screen.findByRole('button', { name: 'Trip actions' });
    getMock.mockReturnValue(new Promise<TripDto>((resolve) => (answer = resolve)));
    await chooseAction('Edit trip');
    await screen.findByLabelText('Trip name');
    await fireEvent.changeText(field('Trip name'), 'Mine');

    // Someone changed the city, the description and (not the same one) the name meanwhile.
    await act(async () =>
      answer({ ...base, name: 'Theirs', destinationCity: 'Fez', description: 'New text' }),
    );
    await waitFor(() => expect(field('Destination city').props.value).toBe('Fez'));
    expect(field('Description (optional)').props.value).toBe('New text');
    expect(field('Trip name').props.value).toBe('Mine'); // never reset
    await waitFor(() => expect(saveButton().props.accessibilityState.disabled).toBe(false));

    updateMock.mockImplementation(async () => ({ ...base, name: 'Mine', destinationCity: 'Fez' }));
    await fireEvent.press(saveButton());
    // The diff is against the verified server state: the city and description are not resent.
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith('old', { name: 'Mine' }, undefined, 'user-1');
  });

  it('a field changed back to what the verified server state has is not modified any more', async () => {
    let answer!: (trip: TripDto) => void;
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
    await screen.findByRole('button', { name: 'Trip actions' });
    getMock.mockReturnValue(new Promise<TripDto>((resolve) => (answer = resolve)));
    await chooseAction('Edit trip');
    await screen.findByLabelText('Trip name');
    await fireEvent.changeText(field('Trip name'), 'Same as theirs');
    await act(async () => answer({ ...base, name: 'Same as theirs' }));
    await waitFor(() => expect(screen.queryByText(checking)).toBeNull());
    expect(saveButton().props.accessibilityState.disabled).toBe(true);
  });

  it('a failed check says so with Retry, and saving stays off until a check works', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
    await screen.findByRole('button', { name: 'Trip actions' });
    getMock.mockRejectedValue(http(500));
    await chooseAction('Edit trip');
    await screen.findByLabelText('Trip name');
    expect(await screen.findByText(/We couldn't check for the latest version/)).toBeTruthy();
    expect(field('Trip name').props.value).toBe('Old souks'); // the form is still usable
    await fireEvent.changeText(field('Trip name'), 'Changed');
    expect(saveButton().props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(saveButton());
    expect(updateMock).not.toHaveBeenCalled();

    getMock.mockResolvedValue(base);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(saveButton().props.accessibilityState.disabled).toBe(false));
    expect(screen.queryByText(/We couldn't check for the latest version/)).toBeNull();
    expect(field('Trip name').props.value).toBe('Changed');
  });

  it.each([404, 400])(
    'a %i during the check says the trip is no longer accessible, with a way back and a clean cache',
    async (status) => {
      await renderRouter(routes, { initialUrl: '/' });
      await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
      await screen.findByRole('button', { name: 'Trip actions' });
      getMock.mockRejectedValue(http(status));
      await chooseAction('Edit trip');
      await screen.findByLabelText('Trip name');
      expect(await screen.findByText(/This trip is no longer accessible to you/)).toBeTruthy();
      expect(screen.queryByText(/was deleted/i)).toBeNull();
      await fireEvent.changeText(field('Trip name'), 'Changed');
      expect(saveButton().props.accessibilityState.disabled).toBe(true);
      // The list does not keep offering the trip.
      expect(
        (client.getQueryData(tripKeys.list('user-1')) as TripDto[]).map((t) => t.id),
      ).not.toContain('old');

      // Way back: the form has typing in it, so it asks first.
      await fireEvent.press(screen.getByRole('button', { name: 'Back to My Trips' }));
      await fireEvent.press(await screen.findByRole('button', { name: 'Discard changes' }));
      expect(screen).toHavePathname('/');
      expect(updateMock).not.toHaveBeenCalled();
    },
  );

  it('with nothing typed, the way back from the inaccessible state leaves at once', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
    await screen.findByRole('button', { name: 'Trip actions' });
    getMock.mockRejectedValue(http(404));
    await chooseAction('Edit trip');
    await screen.findByText(/This trip is no longer accessible to you/);
    await fireEvent.press(screen.getByRole('button', { name: 'Back to My Trips' }));
    expect(screen.queryByText('Discard changes?')).toBeNull();
    expect(screen).toHavePathname('/');
  });
});

describe('trip status', () => {
  it('an in-progress trip is Active on its page and on its card, and sits in the first section', async () => {
    const now = new Date();
    const iso = (offset: number) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    server = [
      { ...base, id: 'now', name: 'Right now', startDate: iso(-1), endDate: iso(1) },
      { ...base, id: 'later', name: 'Later on', startDate: iso(30), endDate: iso(33) },
    ];
    await renderRouter(routes, { initialUrl: '/' });
    const card = await screen.findByLabelText(/^Right now\./);
    expect(card.props.accessibilityLabel).toMatch(/Day 2 of 3\. Active now\.$/);
    // Only a trip that is not the default is announced.
    expect(screen.getByLabelText(/^Later on\./).props.accessibilityLabel).not.toMatch(/Upcoming/);
    await fireEvent.press(card);
    await screen.findByRole('header', { name: 'Right now' });
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
    expect(screen.queryByText('Upcoming')).toBeNull();
  });
});
