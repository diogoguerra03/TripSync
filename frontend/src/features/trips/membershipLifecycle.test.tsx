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
  listInvitations,
  listMembers,
  removeMember,
  transferOwnership,
  type MemberDto,
} from '@/api/collaboration';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { deleteTrip, getTrip, listTrips, type TripDto } from '@/api/trips';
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
 * Removing a member, leaving and handing over a trip, with the real router, My Trips, details page and caches.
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
  transferOwnership: jest.fn(),
}));
jest.mock('@/api/trips', () => ({
  listTrips: jest.fn(),
  getTrip: jest.fn(),
  deleteTrip: jest.fn(),
}));

const listMock = listTrips as jest.Mock;
const getMock = getTrip as jest.Mock;
const membersMock = listMembers as jest.Mock;
const removeMock = removeMember as jest.Mock;
const leaveMock = leaveTrip as jest.Mock;
const transferMock = transferOwnership as jest.Mock;
const invitationsMock = listInvitations as jest.Mock;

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
  [listMock, getMock, membersMock, removeMock, leaveMock, transferMock].forEach((mock) =>
    mock.mockReset(),
  );
  (createInvitation as jest.Mock).mockReset();
  (deleteTrip as jest.Mock).mockReset();
  // Also drops any one-off answer a failed test did not consume.
  invitationsMock.mockReset();
  invitationsMock.mockImplementation(async () => []);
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

describe('transferring ownership', () => {
  const TRIGGER = 'Transfer ownership to Bo';
  const transferToBo = () => pressAndConfirm(TRIGGER, 'Transfer ownership');
  /** Names and role badges in the order they are on the page: each name is followed by its role. */
  const roster = () =>
    screen.getAllByText(/^(Ana|Bo|Cy|Owner|Member)$/).map((node) => node.props.children);
  const before = ['Ana', 'Owner', 'Bo', 'Member', 'Cy', 'Member'];
  const after = ['Bo', 'Owner', 'Ana', 'Member', 'Cy', 'Member'];
  /** What the server holds once the transfer has committed. */
  const commit = () => {
    server = [{ ...owned, role: 'MEMBER', ownerId: 'user-2' }];
    members = [
      member('user-2', 'Bo', 'OWNER'),
      member('user-1', 'Ana', 'MEMBER'),
      member('user-3', 'Cy', 'MEMBER'),
    ];
  };
  const refusal = (status: number, code?: string) =>
    new ApiError('http', status, 'RAW SERVER TEXT', { code, detail: 'RAW SERVER TEXT' });
  const expectOwnerPage = () => {
    expect(button(TRIGGER)).toBeTruthy();
    expect(button('Remove Bo from the trip')).toBeTruthy();
    expect(button('Delete trip')).toBeTruthy();
    expect(button('Invite')).toBeTruthy();
    expect(noButton('Leave trip')).toBeNull();
    expect(roster()).toEqual(before);
  };
  const expectMemberPage = () => {
    expect(roster()).toEqual(after);
    expect(screen.getByText('3 members')).toBeTruthy();
    expect(noButton(/^Transfer ownership/)).toBeNull();
    expect(noButton(/^Remove /)).toBeNull();
    expect(noButton('Delete trip')).toBeNull();
    expect(noButton('Edit trip')).toBeNull();
    expect(noButton('Invite')).toBeNull();
    expect(screen.queryByRole('header', { name: 'Invitations' })).toBeNull();
    expect(button('Leave trip').props.accessibilityState.disabled).toBeFalsy();
  };

  it('is offered to the owner beside each member only', async () => {
    await openTrip();
    expect(button(TRIGGER)).toBeTruthy();
    expect(button('Transfer ownership to Cy')).toBeTruthy();
    expect(noButton('Transfer ownership to Ana')).toBeNull();
    expect(screen.getAllByText('Transfer ownership')).toHaveLength(2);
    expect(screen.getByRole('header', { name: 'Invitations' })).toBeTruthy();
  });

  it('is not offered to a member', async () => {
    mockUserId = 'user-2';
    server = [joined];
    await openTrip();
    expect(noButton(/^Transfer ownership/)).toBeNull();
  });

  it('is asked first, naming the member; Cancel changes nothing', async () => {
    await openTrip();
    await fireEvent.press(button(TRIGGER));
    expect(await screen.findByText('Transfer ownership?')).toBeTruthy();
    expect(
      dialog().getByText(
        "Bo will become the owner of this trip. You'll remain a member and will lose owner-only controls.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/user-2/)).toBeNull();
    await fireEvent.press(dialog().getByRole('button', { name: 'Cancel' }));
    expect(transferMock).not.toHaveBeenCalled();
    expectOwnerPage();
  });

  it('sends once, and no other owner action can start meanwhile', async () => {
    const answer = deferred();
    transferMock.mockReturnValue(answer.promise);
    await openTrip();
    await transferToBo();
    expect(transferMock).toHaveBeenCalledTimes(1);
    expect(transferMock).toHaveBeenCalledWith('old', 'user-2', undefined, 'user-1');
    // Not before the server says so.
    expect(roster()).toEqual(before);
    for (const name of [
      TRIGGER,
      'Transfer ownership to Cy',
      'Remove Bo from the trip',
      'Remove Cy from the trip',
      'Edit trip',
      'Delete trip',
      'Invite',
    ]) {
      expect(button(name).props.accessibilityState.disabled).toBe(true);
    }
    commit();
    await act(async () => answer.resolve());
    expect(await screen.findByText('Ownership transferred.')).toBeTruthy();
    // And nothing stays held back afterwards.
    await waitFor(() => expectMemberPage());
  });

  it('a refused transfer gives the page its actions back', async () => {
    transferMock.mockRejectedValue(refusal(409));
    await openTrip();
    await transferToBo();
    await screen.findByText(/The trip changed while you were working/);
    for (const name of [TRIGGER, 'Edit trip', 'Delete trip', 'Invite']) {
      expect(button(name).props.accessibilityState.disabled).toBeFalsy();
    }
  });

  it('a 403 hides the member controls even while the trip still reads as owned', async () => {
    transferMock.mockRejectedValue(refusal(403));
    await openTrip();
    await transferToBo();
    await screen.findByText('Your role on this trip has changed.');
    await waitFor(() => expect(noButton(/^Transfer ownership/)).toBeNull());
    expect(noButton(/^Remove /)).toBeNull();
    expect(noButton('Invite')).toBeNull();
  });

  it('swaps the roles and the controls from what the server then says', async () => {
    transferMock.mockImplementation(async () => commit());
    await openTrip();
    const asked = invitationsMock.mock.calls.length;
    const reads = [getMock.mock.calls.length, membersMock.mock.calls.length];

    await transferToBo();

    expect(await screen.findByText('Ownership transferred.')).toBeTruthy();
    await waitFor(() => expectMemberPage());
    expect(getMock.mock.calls.length).toBeGreaterThan(reads[0]);
    expect(membersMock.mock.calls.length).toBeGreaterThan(reads[1]);
    // The owner-only list is dropped, never asked for as a member (which would be refused).
    expect(invitationsMock.mock.calls.length).toBe(asked);
    expect(client.getQueryData(memberKeys.invitations('user-1', 'old', 'PENDING'))).toBeUndefined();
    expect(screen.queryByText('Permissions changed')).toBeNull();
    expect(screen).toHavePathname('/trips/old');
    expect(client.getQueryData<TripDto[]>(tripKeys.list('user-1'))?.[0]).toMatchObject({
      role: 'MEMBER',
      ownerId: 'user-2',
      memberCount: 3,
    });
  });

  it('takes the owner controls away at once, even if reading again fails', async () => {
    transferMock.mockImplementation(async () => {
      getMock.mockRejectedValue(net());
      listMock.mockRejectedValue(net());
      membersMock.mockRejectedValue(net());
    });
    await openTrip();
    await transferToBo();
    await screen.findByText('Ownership transferred.');
    await waitFor(() => expectMemberPage());
  });

  it('then lets the former owner leave', async () => {
    transferMock.mockImplementation(async () => commit());
    leaveMock.mockImplementation(async () => {
      server = [];
    });
    await openTrip();
    await transferToBo();
    await waitFor(() => expectMemberPage());
    await pressAndConfirm('Leave trip', 'Leave trip');
    expect(await screen.findByText('You left the trip')).toBeTruthy();
    expect(leaveMock).toHaveBeenCalledWith('old', undefined, 'user-1');
  });

  it.each([
    [refusal(409, 'target_already_owner'), 'That person is already the trip owner.'],
    [refusal(409), 'The trip changed while you were working. It was refreshed; try again.'],
  ])('a refusal (%#) keeps the owner as owner and says why', async (error, text) => {
    transferMock.mockRejectedValue(error);
    await openTrip();
    const reads = membersMock.mock.calls.length;
    await transferToBo();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByText('Ownership not transferred')).toBeTruthy();
    expect(screen.queryByText('Transfer not confirmed')).toBeNull();
    expect(screen.queryByText('Permissions changed')).toBeNull();
    expect(screen.queryByText('Ownership transferred.')).toBeNull();
    expect(screen.queryByText(/RAW SERVER TEXT/)).toBeNull();
    await waitFor(() => expect(membersMock.mock.calls.length).toBeGreaterThan(reads));
    expectOwnerPage();
  });

  const STILL_OWNER = /couldn't confirm the transfer\. You're still the owner right now/;
  const UNKNOWN = /couldn't confirm the transfer\. Check who owns the trip/;

  it.each([[net()], [refusal(500)], [new Error('boom')]])(
    'an unclear answer (%#) with the trip still owned says so and claims no failure',
    async (error) => {
      transferMock.mockRejectedValue(error);
      await openTrip();
      const reads = [getMock.mock.calls.length, membersMock.mock.calls.length];
      await transferToBo();
      expect(await screen.findByText(STILL_OWNER)).toBeTruthy();
      expect(screen.getByText('Transfer not confirmed')).toBeTruthy();
      expect(screen.queryByText('Ownership transferred.')).toBeNull();
      expect(screen.queryByText('Ownership not transferred')).toBeNull();
      expect(screen.queryByText(/RAW SERVER TEXT|boom/)).toBeNull();
      expect(transferMock).toHaveBeenCalledTimes(1);
      expect(getMock.mock.calls.length).toBeGreaterThan(reads[0]);
      await waitFor(() => expect(membersMock.mock.calls.length).toBeGreaterThan(reads[1]));
      expectOwnerPage();
    },
  );

  it('an unclear answer that the trip shows did commit is reported as done', async () => {
    transferMock.mockImplementation(async () => {
      commit();
      throw net();
    });
    await openTrip();
    await transferToBo();
    expect(await screen.findByText('Ownership transferred.')).toBeTruthy();
    expect(screen.queryByText('Transfer not confirmed')).toBeNull();
    expect(transferMock).toHaveBeenCalledTimes(1);
    await waitFor(() => expectMemberPage());
  });

  it('when the check fails too, nothing is claimed, not even a refresh', async () => {
    transferMock.mockImplementation(async () => {
      getMock.mockRejectedValue(net());
      listMock.mockRejectedValue(net());
      membersMock.mockRejectedValue(net());
      throw net();
    });
    await openTrip();
    await transferToBo();
    expect(await screen.findByText(UNKNOWN)).toBeTruthy();
    expect(screen.queryByText(/refreshed/)).toBeNull();
    expect(screen.queryByText(STILL_OWNER)).toBeNull();
    expect(screen.queryByText('Ownership transferred.')).toBeNull();
    expect(screen.queryByText('Ownership not transferred')).toBeNull();
    expect(button(TRIGGER).props.accessibilityState.disabled).toBeFalsy();
  });

  it.each([
    ['confirmed', false, 'Ownership transferred.'],
    ['unconfirmed', true, 'Ownership transferred.'],
  ])(
    'a refused invitation read during a %s transfer adds no second message',
    async (_, lost, message) => {
      const answer = deferred();
      transferMock.mockReturnValue(answer.promise);
      await openTrip();
      await transferToBo();
      // Committed on the server before the answer: the owner-only list is refused meanwhile.
      commit();
      invitationsMock.mockImplementationOnce(async () => {
        throw refusal(403);
      });
      const asked = invitationsMock.mock.calls.length;
      await fireEvent.press(screen.getByRole('tab', { name: 'All' }));
      await waitFor(() => expect(invitationsMock.mock.calls.length).toBeGreaterThan(asked));
      expect(screen.queryByText('Permissions changed')).toBeNull();

      await act(async () => (lost ? answer.reject(net()) : answer.resolve()));

      expect(await screen.findByText(message)).toBeTruthy();
      expect(screen.queryByText('Permissions changed')).toBeNull();
      await waitFor(() => expectMemberPage());
    },
  );

  it('cannot start while a removal is pending', async () => {
    const answer = deferred();
    removeMock.mockReturnValue(answer.promise);
    await openTrip();
    await pressAndConfirm('Remove Bo from the trip', 'Remove member');
    for (const name of [TRIGGER, 'Transfer ownership to Cy']) {
      expect(button(name).props.accessibilityState.disabled).toBe(true);
    }
    await fireEvent.press(button('Transfer ownership to Cy'));
    expect(screen.queryByText('Transfer ownership?')).toBeNull();
    expect(transferMock).not.toHaveBeenCalled();

    members = members.filter((m) => m.userId !== 'user-2');
    await act(async () => answer.resolve());
    await screen.findByText('Member removed.');
    expect(button('Transfer ownership to Cy').props.accessibilityState.disabled).toBeFalsy();
  });

  it.each([
    ['a transfer', undefined],
    ['a refused transfer', refusal(403)],
  ])('owner controls come back when ownership is regained after %s', async (_, error) => {
    const invitation = (inviteeEmail: string) => ({
      id: inviteeEmail,
      tripId: 'old',
      inviteeType: 'EMAIL' as const,
      inviteeEmail,
      inviteeUsername: null,
      status: 'PENDING' as const,
      createdAt: '2026-11-20T10:00:00Z',
      lastSentAt: '2026-11-20T10:00:00Z',
      expiresAt: '2099-01-01T00:00:00Z',
    });
    const original = members;
    invitationsMock.mockImplementationOnce(async () => [invitation('then@example.com')]);
    transferMock.mockImplementation(async () => {
      commit();
      if (error) throw error;
    });
    await openTrip();
    expect(await screen.findByText('then@example.com')).toBeTruthy();
    await transferToBo();
    await waitFor(() => expectMemberPage());

    // Handed back elsewhere; this device only learns it from the server.
    server = [owned];
    members = original;
    invitationsMock.mockImplementationOnce(async () => [invitation('now@example.com')]);
    await act(async () => {
      await client.invalidateQueries({ queryKey: tripKeys.detail('user-1', 'old') });
      await client.invalidateQueries({ queryKey: memberKeys.list('user-1', 'old'), exact: true });
    });

    await waitFor(() => expectOwnerPage());
    expect(button('Edit trip').props.accessibilityState.disabled).toBeFalsy();
    expect(await screen.findByText('now@example.com')).toBeTruthy();
    expect(screen.queryByText('then@example.com')).toBeNull();
    expect(noButton(/Check again/i)).toBeNull();
  });

  it('a delete refused because the trip changed hands takes the owner controls away', async () => {
    await openTrip();
    (deleteTrip as jest.Mock).mockImplementation(async () => {
      commit();
      throw refusal(403);
    });
    await pressAndConfirm('Delete trip', 'Delete trip');
    await waitFor(() => expectMemberPage());
    expect(client.getQueryState(tripKeys.list('user-1'))?.isInvalidated).toBe(true);
  });

  it.each([
    ['the trip still reads as owned', false],
    ['the check fails', true],
  ])(
    'an invitation list first asked for during an unconfirmed transfer is not left loading when %s',
    async (_, offline) => {
      const answer = deferred();
      transferMock.mockReturnValue(answer.promise);
      await openTrip();
      await transferToBo();
      invitationsMock.mockImplementationOnce(() => new Promise(() => {}));
      await fireEvent.press(screen.getByRole('tab', { name: 'All' }));
      expect(screen.getByText('Loading invitations')).toBeTruthy();
      if (offline) getMock.mockRejectedValue(net());

      await act(async () => answer.reject(net()));

      expect(await screen.findByText('Transfer not confirmed')).toBeTruthy();
      expect(await screen.findByText('No invitations yet')).toBeTruthy();
      expect(screen.queryByText('Loading invitations')).toBeNull();
    },
  );

  it('a member who is gone meanwhile leaves the list, and ownership stays', async () => {
    transferMock.mockImplementation(async () => {
      members = members.filter((m) => m.userId !== 'user-2');
      throw refusal(404, 'member_not_found');
    });
    await openTrip();
    await transferToBo();
    expect(await screen.findByText('That person is no longer a member of this trip.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Bo')).toBeNull());
    expect(button('Transfer ownership to Cy')).toBeTruthy();
    expect(button('Delete trip')).toBeTruthy();
  });

  it('a trip that is gone says so', async () => {
    transferMock.mockImplementation(async () => {
      server = [];
      throw refusal(404);
    });
    await openTrip();
    await transferToBo();
    expect(await screen.findByText('Trip not found')).toBeTruthy();
    expect(screen.queryByText('Ownership transferred.')).toBeNull();
  });

  it('a 403 means someone else owns it now: the controls go', async () => {
    transferMock.mockImplementation(async () => {
      commit();
      throw refusal(403);
    });
    await openTrip();
    await transferToBo();
    expect(await screen.findByText('Your role on this trip has changed.')).toBeTruthy();
    expect(screen.getByText('Ownership not transferred')).toBeTruthy();
    expect(screen.queryByText('Transfer not confirmed')).toBeNull();
    expect(screen.queryByText('Permissions changed')).toBeNull();
    await waitFor(() => expectMemberPage());
  });

  it('a question left open across an account change sends nothing', async () => {
    await openTrip();
    await fireEvent.press(button(TRIGGER));
    await screen.findByTestId('alert-dialog');
    await switchUser('user-2');
    expect(screen.queryByTestId('alert-dialog')).toBeNull();
    expect(transferMock).not.toHaveBeenCalled();
  });

  it.each([
    ['success', null],
    ['refusal', refusal(403)],
    ['lost answer', net()],
  ])('a late %s after an account change leaves the next account alone', async (_, error) => {
    const answer = deferred();
    transferMock.mockReturnValue(answer.promise);
    await openTrip();
    await transferToBo();
    // The next account's own data, in which it happens to own a trip with the same id. A write
    // meant for the first account would change it, and no read after the switch could repair it.
    const theirs: TripDto = { ...owned, ownerId: 'user-2' };
    const roster2 = [member('user-2', 'Bo', 'OWNER'), member('user-1', 'Ana', 'MEMBER')];
    const never = () => new Promise<never>(() => {});
    getMock.mockImplementation((_id: string, _signal: unknown, forUser: string) =>
      forUser === 'user-1' ? Promise.reject(new ApiError('session_changed', 0, 'x')) : never(),
    );
    listMock.mockImplementation(never);
    membersMock.mockImplementation(never);
    client.setQueryData(tripKeys.list('user-2'), [theirs]);
    client.setQueryData(tripKeys.detail('user-2', 'old'), theirs);
    client.setQueryData(memberKeys.list('user-2', 'old'), roster2);
    await switchUser('user-2');

    await act(async () => (error ? answer.reject(error) : answer.resolve()));

    expect(screen.queryByText('Ownership transferred.')).toBeNull();
    expect(screen.queryByText('Ownership not transferred')).toBeNull();
    expect(screen.queryByText('Transfer not confirmed')).toBeNull();
    expect(screen).toHavePathname('/trips/old');
    expect(client.getQueryData(tripKeys.detail('user-2', 'old'))).toEqual(theirs);
    expect(client.getQueryData(tripKeys.list('user-2'))).toEqual([theirs]);
    expect(client.getQueryData(memberKeys.list('user-2', 'old'))).toEqual(roster2);
    expect(button('Delete trip').props.accessibilityState.disabled).toBeFalsy();
  });
});
