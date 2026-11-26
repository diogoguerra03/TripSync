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
import {
  createInvitation,
  leaveTrip,
  listMembers,
  removeMember,
  type MemberDto,
} from '@/api/collaboration';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { getTrip, listTrips, type TripDto } from '@/api/trips';
import { unstable_settings } from '@/app/_layout';
import MyTrips from '@/app/(tabs)/index';
import TripLayout, { unstable_settings as tripSettings } from '@/app/(tabs)/trips/[id]/_layout';
import TripDetailsRoute from '@/app/(tabs)/trips/[id]/index';
import TripInvite from '@/app/(tabs)/trips/[id]/invite';
import { FeedbackProvider } from '@/components/feedback';
import { RootNavigator } from '@/features/auth/RootNavigator';
import { memberKeys } from '@/features/members/memberKeys';
import { seedCurrentUsers } from '@/features/profile/seedCurrentUser';

import { tripKeys } from './useTrips';

/**
 * Removing a member and leaving a trip, with the real router, My Trips, details page and caches.
 * Only the network and the session are stand-ins.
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
  listMembers: jest.fn(),
  listInvitations: jest.fn(async () => []),
  createInvitation: jest.fn(),
  removeMember: jest.fn(),
  leaveTrip: jest.fn(),
}));
jest.mock('@/api/trips', () => ({ listTrips: jest.fn(), getTrip: jest.fn() }));

const listMock = listTrips as jest.Mock;
const getMock = getTrip as jest.Mock;
const membersMock = listMembers as jest.Mock;
const removeMock = removeMember as jest.Mock;
const leaveMock = leaveTrip as jest.Mock;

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
const member = (userId: string, displayName: string, role: MemberDto['role']): MemberDto => ({
  userId,
  displayName,
  role,
  joinedAt: '2026-01-01T00:00:00Z',
});

const http = (status: number) => new ApiError('http', status, 'RAW SERVER TEXT');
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
  '(tabs)/trips/[id]/invite': TripInvite,
};

let server: TripDto[] = [];
let members: MemberDto[] = [];

beforeEach(() => {
  [listMock, getMock, membersMock, removeMock, leaveMock, createInvitation as jest.Mock].forEach(
    (mock) => mock.mockReset(),
  );
  mockUserId = 'user-1';
  client = createQueryClient({ retryDelay: 0 });
  seedCurrentUsers(client);
  server = [owned];
  members = [
    member('user-1', 'Ana', 'OWNER'),
    member('user-2', 'Bo', 'MEMBER'),
    member('user-3', 'Cy', 'MEMBER'),
  ];
  listMock.mockImplementation(async () => server);
  getMock.mockImplementation(async (id: string) => {
    const found = server.find((t) => t.id === id);
    if (!found) throw http(404);
    return found;
  });
  membersMock.mockImplementation(async () => {
    if (server.length === 0) throw http(404);
    return members;
  });
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
});

const card = () => screen.queryByLabelText(/^Old souks\./);
const dialog = () => within(screen.getByTestId('alert-dialog'));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const noButton = (name: string | RegExp) => screen.queryByRole('button', { name });
/** From My Trips to the trip's page, as a user would. */
async function openTrip() {
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
  await screen.findByRole('header', { name: 'Old souks' });
  await screen.findByText('Bo');
}
async function pressAndConfirm(trigger: string, confirmLabel: string) {
  await fireEvent.press(button(trigger));
  await screen.findByTestId('alert-dialog');
  await fireEvent.press(dialog().getByRole('button', { name: confirmLabel }));
}
function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('the owner', () => {
  const removeBo = () => pressAndConfirm('Remove Bo from the trip', 'Remove member');

  it('has Remove beside each member only, and no Leave trip', async () => {
    await openTrip();
    expect(button('Remove Bo from the trip')).toBeTruthy();
    expect(button('Remove Cy from the trip')).toBeTruthy();
    expect(noButton('Remove Ana from the trip')).toBeNull();
    expect(screen.getAllByText('Remove')).toHaveLength(2);
    expect(noButton('Leave trip')).toBeNull();
    expect(screen.queryByText('Leave trip')).toBeNull();
    expect(button('Delete trip')).toBeTruthy();
  });

  it('is asked first; Cancel sends nothing', async () => {
    await openTrip();
    await fireEvent.press(button('Remove Bo from the trip'));
    expect(await screen.findByText('Remove member?')).toBeTruthy();
    expect(
      dialog().getByText(
        'Bo will lose access to the trip. They can only rejoin through a new invitation.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/user-2/)).toBeNull();
    await fireEvent.press(dialog().getByRole('button', { name: 'Cancel' }));
    expect(removeMock).not.toHaveBeenCalled();
    expect(screen.getByText('Bo')).toBeTruthy();
  });

  it('removes after the answer: the row and the count follow, once', async () => {
    const answer = deferred();
    removeMock.mockReturnValue(answer.promise);
    await openTrip();
    await removeBo();
    expect(removeMock).toHaveBeenCalledTimes(1);
    expect(removeMock).toHaveBeenCalledWith('old', 'user-2', undefined, 'user-1');
    // Not before the server says so, and nothing else can be removed meanwhile.
    expect(screen.getByText('Bo')).toBeTruthy();
    expect(button('Remove Cy from the trip').props.accessibilityState.disabled).toBe(true);

    members = members.filter((m) => m.userId !== 'user-2');
    await act(async () => answer.resolve());
    expect(await screen.findByText('Member removed.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Bo')).toBeNull());
    expect(screen.getByText('2 members')).toBeTruthy();
    // They can be invited again.
    expect(button('Invite').props.accessibilityState.disabled).toBeFalsy();
  });

  it.each([
    [http(409), "The trip owner can't be removed."],
    [http(403), 'Your role on this trip has changed.'],
    [http(404), 'That person is no longer a member, or the trip has changed.'],
  ])('a refusal (%#) keeps the member and says why', async (error, text) => {
    removeMock.mockRejectedValue(error);
    await openTrip();
    const reads = membersMock.mock.calls.length;
    await removeBo();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByText('Bo')).toBeTruthy();
    expect(screen.queryByText(/RAW SERVER TEXT/)).toBeNull();
    expect(screen.queryByText('Member removed.')).toBeNull();
    await waitFor(() => expect(membersMock.mock.calls.length).toBeGreaterThan(reads));
  });

  it('an unclear answer is not reported as removed and the list is read again', async () => {
    removeMock.mockRejectedValue(net());
    await openTrip();
    const reads = membersMock.mock.calls.length;
    await removeBo();
    expect(await screen.findByText(/couldn't confirm the member was removed/)).toBeTruthy();
    expect(removeMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Bo')).toBeTruthy();
    await waitFor(() => expect(membersMock.mock.calls.length).toBeGreaterThan(reads));
  });

  it('a late answer after an account change tells the next account nothing', async () => {
    const answer = deferred();
    removeMock.mockReturnValue(answer.promise);
    await openTrip();
    await removeBo();
    client.setQueryData(tripKeys.detail('user-2', 'old'), joined);
    client.setQueryData(memberKeys.list('user-2', 'old'), members);
    await switchUser('user-2');

    await act(async () => answer.resolve());

    expect(screen.queryByText('Member removed.')).toBeNull();
    expect(client.getQueryData(memberKeys.list('user-2', 'old'))).toHaveLength(3);
  });
});

describe('a member', () => {
  beforeEach(() => {
    mockUserId = 'user-2';
    server = [joined];
  });
  const leaveAndConfirm = () => pressAndConfirm('Leave trip', 'Leave trip');
  const gone = () => {
    server = [];
  };

  it('has Leave trip and no owner controls', async () => {
    await openTrip();
    expect(button('Leave trip')).toBeTruthy();
    expect(noButton(/^Remove /)).toBeNull();
    expect(noButton('Delete trip')).toBeNull();
    expect(noButton('Invite')).toBeNull();
  });

  it('is asked first; Cancel sends nothing', async () => {
    await openTrip();
    await fireEvent.press(button('Leave trip'));
    expect(await screen.findByText('Leave this trip?')).toBeTruthy();
    expect(
      dialog().getByText(
        "You'll lose access to this trip. To join again, you'll need a new invitation.",
      ),
    ).toBeTruthy();
    await fireEvent.press(dialog().getByRole('button', { name: 'Cancel' }));
    expect(leaveMock).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/trips/old');
  });

  it('leaves: My Trips without the trip, caches gone, one message, and no way back in', async () => {
    leaveMock.mockImplementation(async () => gone());
    await openTrip();
    await leaveAndConfirm();

    expect(await screen.findByText('You left the trip')).toBeTruthy();
    expect(leaveMock).toHaveBeenCalledTimes(1);
    expect(leaveMock).toHaveBeenCalledWith('old', undefined, 'user-2');
    expect(screen).toHavePathname('/');
    await waitFor(() => expect(card()).toBeNull());
    expect(screen.queryByText('Trip no longer accessible')).toBeNull();
    await waitFor(() => {
      expect(client.getQueryData(tripKeys.detail('user-2', 'old'))).toBeUndefined();
      expect(client.getQueryData(memberKeys.list('user-2', 'old'))).toBeUndefined();
    });

    await act(async () => router.navigate('/trips/old'));
    expect(await screen.findByText('Trip not found')).toBeTruthy();
    expect(screen.queryByText('Mint tea and spices.')).toBeNull();
    expect(screen.queryByText('Bo')).toBeNull();
  });

  it('while leaving, nothing about the trip is asked again and a second press does nothing', async () => {
    const answer = deferred();
    leaveMock.mockReturnValue(answer.promise);
    await openTrip();
    await leaveAndConfirm();
    expect(await screen.findByText('Leaving this trip...')).toBeTruthy();
    const reads = [getMock.mock.calls.length, membersMock.mock.calls.length];
    expect(button('Leave trip').props.accessibilityState.disabled).toBe(true);
    // The server has already let go: any read now would answer "no access".
    gone();
    await act(async () => {
      await client.invalidateQueries({ queryKey: tripKeys.detail('user-2', 'old') });
      await client.invalidateQueries({ queryKey: memberKeys.list('user-2', 'old') });
    });
    expect([getMock.mock.calls.length, membersMock.mock.calls.length]).toEqual(reads);
    expect(screen.queryByText('Trip not found')).toBeNull();

    await act(async () => answer.resolve());
    expect(await screen.findByText('You left the trip')).toBeTruthy();
    expect(screen.queryByText('Trip no longer accessible')).toBeNull();
  });

  it.each([
    [http(409), "The trip owner can't leave the trip."],
    [
      net(),
      "We couldn't confirm that you left. You still have access right now; you can try again.",
    ],
  ])('a failure (%#) keeps the trip and says so', async (error, text) => {
    leaveMock.mockRejectedValue(error);
    await openTrip();
    await leaveAndConfirm();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen).toHavePathname('/trips/old');
    expect(screen.getByText('Mint tea and spices.')).toBeTruthy();
    expect(screen.queryByText('You left the trip')).toBeNull();
    expect(screen.queryByText(/RAW SERVER TEXT/)).toBeNull();
    await waitFor(() => expect(button('Leave trip').props.accessibilityState.disabled).toBeFalsy());
  });

  it('a problem is not shown again on the next visit', async () => {
    leaveMock.mockRejectedValue(http(409));
    await openTrip();
    await leaveAndConfirm();
    await screen.findByText("The trip owner can't leave the trip.");
    await act(async () => router.navigate('/'));
    await act(async () => router.navigate('/trips/old'));
    await screen.findByText('Mint tea and spices.');
    expect(screen.queryByText("The trip owner can't leave the trip.")).toBeNull();
  });

  it('pressing twice asks once and sends once', async () => {
    leaveMock.mockImplementation(async () => gone());
    await openTrip();
    const trigger = button('Leave trip');
    await fireEvent.press(trigger);
    await fireEvent.press(trigger);
    await screen.findByTestId('alert-dialog');
    await fireEvent.press(dialog().getByRole('button', { name: 'Leave trip' }));
    await screen.findByText('You left the trip');
    expect(screen.queryByTestId('alert-dialog')).toBeNull();
    expect(leaveMock).toHaveBeenCalledTimes(1);
  });

  it('a question left open across an account change sends nothing', async () => {
    await openTrip();
    await fireEvent.press(button('Leave trip'));
    await screen.findByTestId('alert-dialog');
    await switchUser('user-1');
    const confirmButton = screen.queryByTestId('alert-dialog');
    if (confirmButton) {
      await fireEvent.press(dialog().getByRole('button', { name: 'Leave trip' }));
    }
    expect(leaveMock).not.toHaveBeenCalled();
  });

  it('invited again later, the trip opens normally with Leave trip available', async () => {
    leaveMock.mockImplementation(async () => gone());
    await openTrip();
    await leaveAndConfirm();
    await screen.findByText('You left the trip');
    await waitFor(() => expect(card()).toBeNull());

    server = [joined];
    await act(async () => {
      await client.invalidateQueries({ queryKey: tripKeys.list('user-2') });
    });
    await fireEvent.press(await screen.findByLabelText(/^Old souks\./));
    expect(await screen.findByText('Mint tea and spices.')).toBeTruthy();
    expect(await screen.findByText('Bo')).toBeTruthy();
    expect(button('Leave trip').props.accessibilityState.disabled).toBeFalsy();
  });

  it('when neither the answer nor the check arrives, nothing is claimed', async () => {
    leaveMock.mockRejectedValue(net());
    await openTrip();
    getMock.mockRejectedValue(net());
    await leaveAndConfirm();
    expect(await screen.findByText(/couldn't confirm that you left/)).toBeTruthy();
    expect(screen).toHavePathname('/trips/old');
  });

  it('a lost answer followed by a 404 check does not claim the leave but moves on', async () => {
    leaveMock.mockImplementation(async () => {
      gone();
      throw net();
    });
    await openTrip();
    await leaveAndConfirm();
    expect(await screen.findByText('Trip no longer accessible')).toBeTruthy();
    expect(screen.queryByText('You left the trip')).toBeNull();
    expect(screen).toHavePathname('/');
    await waitFor(() => expect(card()).toBeNull());
  });

  it('an answer that arrives after the user went elsewhere does not move them', async () => {
    const answer = deferred();
    leaveMock.mockReturnValue(answer.promise);
    await openTrip();
    await leaveAndConfirm();
    await act(async () => router.navigate('/'));
    gone();
    await act(async () => answer.resolve());
    expect(await screen.findByText('You left the trip')).toBeTruthy();
    expect(screen).toHavePathname('/');
    await waitFor(() => expect(card()).toBeNull());
    expect(client.getQueryData(tripKeys.detail('user-2', 'old'))).toBeUndefined();
  });

  it('a late answer after an account change leaves the next account alone', async () => {
    const answer = deferred();
    leaveMock.mockReturnValue(answer.promise);
    await openTrip();
    await leaveAndConfirm();
    // As the real provider does on a user change, then the next account's own data.
    await act(async () => client.removeQueries({ queryKey: tripKeys.all('user-2') }));
    client.setQueryData(tripKeys.list('user-1'), [joined]);
    client.setQueryData(tripKeys.detail('user-1', 'old'), joined);
    await switchUser('user-1');

    await act(async () => answer.resolve());

    expect(screen.queryByText('You left the trip')).toBeNull();
    expect(screen).toHavePathname('/trips/old');
    expect(client.getQueryData(tripKeys.list('user-1'))).toHaveLength(1);
    expect(client.getQueryData(tripKeys.detail('user-1', 'old'))).toBeTruthy();
  });
});
