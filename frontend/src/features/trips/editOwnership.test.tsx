import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';
import { Text } from 'react-native';

import { ApiError } from '@/api/client';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { memberKeys } from '@/features/members/memberKeys';
import { getTrip, listTrips, updateTrip, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import MyTrips from '@/app/(tabs)/index';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import TripEdit from '@/app/(tabs)/trips/[id]/edit';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';

import { tripKeys } from './useTrips';

/**
 * Only the owner uses the Edit trip dialog, however it was reached, and the server's current answer
 * decides who that is (ownership can be transferred while the app is open).
 */

let mockUserId = 'user-1';
const mockSubscribers = new Set<() => void>();
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => {
    const id = jest.requireActual('react').useSyncExternalStore(
      (cb: () => void) => {
        mockSubscribers.add(cb);
        return () => mockSubscribers.delete(cb);
      },
      () => mockUserId,
    );
    return { status: 'signedIn', user: { id } };
  },
}));
const switchUser = (id: string) =>
  act(async () => {
    mockUserId = id;
    mockSubscribers.forEach((cb) => cb());
  });
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/invitations', () => ({ listMyInvitations: async () => [] }));
jest.mock('@/api/collaboration', () => ({
  listMembers: jest.fn(async () => []),
  listInvitations: jest.fn(async () => []),
}));
jest.mock('@/api/trips', () => ({
  listTrips: jest.fn(),
  getTrip: jest.fn(),
  updateTrip: jest.fn(),
}));

const listMock = listTrips as jest.Mock;
const getMock = getTrip as jest.Mock;
const updateMock = updateTrip as jest.Mock;

const owned: TripDto = {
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
  role: 'OWNER',
  memberCount: 3,
};
const joined: TripDto = { ...owned, ownerId: 'user-9', role: 'MEMBER' };
const forbidden = () => new ApiError('http', 403, 'RAW SERVER TEXT');
const net = () => new ApiError('network', 0, 'x');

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
const slot = () => {
  const { Slot } = jest.requireActual('expo-router');
  return <Slot />;
};
const routes = {
  _layout: { default: Root, unstable_settings },
  '(auth)/_layout': slot,
  '(auth)/login': () => <Text>login</Text>,
  '(tabs)/_layout': slot,
  '(tabs)/index': MyTrips,
  '(tabs)/trips/[id]/_layout': { default: TripLayout, unstable_settings: tripSettings },
  '(tabs)/trips/[id]/index': TripDetailsRoute,
  '(tabs)/trips/[id]/edit': TripEdit,
};

let server: TripDto = owned;

beforeEach(() => {
  [listMock, getMock, updateMock].forEach((mock) => mock.mockReset());
  mockUserId = 'user-1';
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  server = owned;
  listMock.mockImplementation(async () => [server]);
  getMock.mockImplementation(async () => server);
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
});

const OWNER_ONLY = 'Only the owner can edit this trip';
const LOST = /so these changes can't be saved/;
const openDirectly = () => renderRouter(routes, { initialUrl: '/trips/old/edit' });
const save = () => screen.queryByRole('button', { name: 'Save changes' });
const nameField = () => screen.queryByDisplayValue(/Old souks|Typed name/);
/** The server answers the next read of the trip with `next`. */
const readsNow = async (next: TripDto) => {
  server = next;
  await act(async () => {
    await client.invalidateQueries({ queryKey: tripKeys.detail('user-1', 'old') });
  });
};
async function openForm() {
  await openDirectly();
  await waitFor(() => expect(nameField()).toBeTruthy());
}
async function type(name: string) {
  await fireEvent.changeText(screen.getByDisplayValue('Old souks'), name);
}

it('a member opening the link gets an explanation and no form', async () => {
  server = joined;
  mockUserId = 'user-2';
  await openDirectly();
  expect(await screen.findByText(OWNER_ONLY)).toBeTruthy();
  expect(nameField()).toBeNull();
  expect(save()).toBeNull();
  await fireEvent.press(screen.getByText('Close'));
  await waitFor(() => expect(screen).toHavePathname('/trips/old'));
  expect(updateMock).not.toHaveBeenCalled();
});

it('a saved copy that says owner is overruled by the server, before anything was typed', async () => {
  client.setQueryData(tripKeys.detail('user-1', 'old'), owned);
  server = joined;
  await openDirectly();
  expect(await screen.findByText(OWNER_ONLY)).toBeTruthy();
  expect(save()).toBeNull();
});

it('a saved copy that says member neither refuses nor shows the form by itself', async () => {
  client.setQueryData(tripKeys.detail('user-1', 'old'), joined);
  let answer!: (trip: TripDto) => void;
  getMock.mockReturnValue(new Promise<TripDto>((resolve) => (answer = resolve)));
  await openDirectly();
  expect(await screen.findByText('Loading trip')).toBeTruthy();
  expect(screen.queryByText(OWNER_ONLY)).toBeNull();
  expect(nameField()).toBeNull();

  // Ownership was regained: the server's answer opens the form.
  await act(async () => answer(owned));
  await waitFor(() => expect(nameField()).toBeTruthy());
});

it('a saved member copy that cannot be checked offers a retry, not the form', async () => {
  client.setQueryData(tripKeys.detail('user-1', 'old'), joined);
  getMock.mockRejectedValue(net());
  await openDirectly();
  expect(await screen.findByText('Could not load this trip')).toBeTruthy();
  expect(screen.queryByText(OWNER_ONLY)).toBeNull();
  expect(nameField()).toBeNull();

  getMock.mockImplementation(async () => owned);
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(nameField()).toBeTruthy());
});

it('losing ownership replaces an untouched form', async () => {
  await openForm();
  await readsNow(joined);
  expect(await screen.findByText(OWNER_ONLY)).toBeTruthy();
  expect(save()).toBeNull();
});

it('losing ownership keeps what was typed but turns Save off; regaining it turns it on', async () => {
  await openForm();
  await type('Typed name');
  await readsNow(joined);
  expect(await screen.findByText(LOST)).toBeTruthy();
  expect(screen.getByDisplayValue('Typed name')).toBeTruthy();
  expect(save()?.props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(save()!);
  expect(updateMock).not.toHaveBeenCalled();

  await readsNow(owned);
  await waitFor(() => expect(screen.queryByText(LOST)).toBeNull());
  expect(screen.getByDisplayValue('Typed name')).toBeTruthy();
  expect(save()?.props.accessibilityState.disabled).toBeFalsy();
});

it('a save refused with 403 reads the role again and stops further saves', async () => {
  updateMock.mockImplementation(async () => {
    server = joined;
    throw forbidden();
  });
  await openForm();
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  await type('Typed name');
  await waitFor(() => expect(save()?.props.accessibilityState.disabled).toBeFalsy());
  await fireEvent.press(save()!);

  expect(await screen.findByText(LOST)).toBeTruthy();
  expect(invalidate).toHaveBeenCalledWith({ queryKey: tripKeys.list('user-1') });
  // `exact`: without it the owner-only invitation lists would be asked for again.
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: memberKeys.list('user-1', 'old'),
    exact: true,
  });
  expect(screen.queryByText(/RAW SERVER TEXT/)).toBeNull();
  expect(save()?.props.accessibilityState.disabled).toBe(true);
  expect(updateMock).toHaveBeenCalledTimes(1);
  expect(client.getQueryData<TripDto>(tripKeys.detail('user-1', 'old'))?.role).toBe('MEMBER');
});

/** Sends a save whose answer the test controls. */
async function sendSave() {
  let fail!: (error: unknown) => void;
  updateMock.mockReturnValue(new Promise((_, reject) => (fail = reject)));
  await openForm();
  await type('Typed name');
  await waitFor(() => expect(save()?.props.accessibilityState.disabled).toBeFalsy());
  await fireEvent.press(save()!);
  await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
  return (error: unknown) => act(async () => fail(error));
}

it('a lost save and a lost role keep the notice and the way to check', async () => {
  const fail = await sendSave();
  // While the save runs the server shows the typed value and a new owner.
  await readsNow({ ...joined, name: 'Typed name' });
  expect(screen.queryByText(OWNER_ONLY)).toBeNull();

  await fail(net());

  expect(await screen.findByRole('button', { name: 'Reload trip' })).toBeTruthy();
  expect(screen.queryByText(OWNER_ONLY)).toBeNull();
  expect(await screen.findByText(LOST)).toBeTruthy();
  expect(save()?.props.accessibilityState.disabled).toBe(true);
});

it('"Reload trip" after losing ownership never offers to save again', async () => {
  const fail = await sendSave();
  await fail(net());
  server = joined;
  await fireEvent.press(await screen.findByRole('button', { name: 'Reload trip' }));

  expect(await screen.findByText('Those changes are not on the server.')).toBeTruthy();
  expect(screen.queryByText(/You can save again/)).toBeNull();
  await waitFor(() => expect(screen.getAllByText(LOST)).toHaveLength(1));
  expect(screen.getByDisplayValue('Typed name')).toBeTruthy();
  expect(save()?.props.accessibilityState.disabled).toBe(true);
  expect(updateMock).toHaveBeenCalledTimes(1);
});

it('another account does not inherit the open form', async () => {
  await openForm();
  await type('Typed name');
  server = joined;
  await switchUser('user-2');
  expect(await screen.findByText(OWNER_ONLY)).toBeTruthy();
  expect(screen.queryByDisplayValue('Typed name')).toBeNull();
  expect(save()).toBeNull();
});
