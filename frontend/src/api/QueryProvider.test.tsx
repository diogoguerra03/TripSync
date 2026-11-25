import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';

import { getMe } from '@/api/me';
import { listTrips, type TripDto } from '@/api/trips';
import { useAuth } from '@/features/auth/AuthProvider';
import { invitationKeys } from '@/features/invitations/invitationKeys';
import { memberKeys } from '@/features/members/memberKeys';
import { tripKeys, useTrips } from '@/features/trips/useTrips';

import { QueryProvider } from './QueryProvider';
import { clearQueryClient } from './queryClient';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/api/trips', () => ({ listTrips: jest.fn() }));
jest.mock('@/api/me', () => ({ getMe: jest.fn() }));
jest.mock('expo-router', () => ({ useFocusEffect: () => {} }));

const authAs = (userId: string | null) =>
  (useAuth as jest.Mock).mockReturnValue({
    status: userId ? 'signedIn' : 'signedOut',
    user: userId ? { id: userId } : null,
  });

/** Everything cached that does not belong to `userId` (the new user's own current-user request is expected). */
const othersThan = (userId: string) =>
  client
    .getQueryCache()
    .getAll()
    .filter((q) => q.queryKey[1] !== userId);

let client!: QueryClient;
function Probe() {
  const current = useQueryClient();
  useEffect(() => {
    client = current;
  }, [current]);
  return null;
}

/** Shows the data of the caller's own key, the way `useTrips` does. */
function Trips({ userId }: { userId: string }) {
  const { data } = useQuery({
    queryKey: tripKeys.list(userId),
    queryFn: async () => [`trip of ${userId}`],
  });
  return <Text>{data ? data.join(',') : 'loading'}</Text>;
}

beforeEach(() => {
  (useAuth as jest.Mock).mockReset();
  // The current-user request never answers here: these tests are about the other entries.
  (getMe as jest.Mock).mockReset().mockReturnValue(new Promise(() => {}));
});
afterEach(async () => {
  // Unmount first: a removed observer would otherwise schedule a new garbage-collection timer.
  await cleanup();
  if (client) clearQueryClient(client);
});

describe('QueryProvider cache isolation', () => {
  it('includes the user id in the trips query keys', () => {
    expect(tripKeys.list('u1')).toEqual(['trips', 'u1', 'list']);
    expect(tripKeys.list('u1')).not.toEqual(tripKeys.list('u2'));
    expect(tripKeys.all('u1')).toEqual(['trips', 'u1']);
  });

  it('empties the cache when the user signs out', async () => {
    authAs('u1');
    const view = await render(
      <QueryProvider>
        <Probe />
      </QueryProvider>,
    );
    client.setQueryData(tripKeys.list('u1'), ['secret trip']);
    expect(client.getQueryData(tripKeys.list('u1'))).toEqual(['secret trip']);

    authAs(null);
    await act(async () =>
      view.rerender(
        <QueryProvider>
          <Probe />
        </QueryProvider>,
      ),
    );
    expect(client.getQueryData(tripKeys.list('u1'))).toBeUndefined();
    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });

  it('empties the cache when another user signs in on the same device', async () => {
    authAs('u1');
    const view = await render(
      <QueryProvider>
        <Probe />
      </QueryProvider>,
    );
    client.setQueryData(tripKeys.list('u1'), ['trip of user 1']);

    authAs('u2');
    await act(async () =>
      view.rerender(
        <QueryProvider>
          <Probe />
        </QueryProvider>,
      ),
    );
    expect(othersThan('u2')).toHaveLength(0);
    expect(client.getQueryData(tripKeys.list('u1'))).toBeUndefined();
  });

  it('a different user never sees the previous user trips, even while the screen stays mounted', async () => {
    authAs('u1');
    const tree = (id: string) => (
      <QueryProvider>
        <Probe />
        <Trips userId={id} />
      </QueryProvider>
    );
    const view = await render(tree('u1'));
    expect(await screen.findByText('trip of u1')).toBeTruthy();

    authAs('u2');
    await act(async () => view.rerender(tree('u2')));
    expect(screen.queryByText('trip of u1')).toBeNull();
    expect(await screen.findByText('trip of u2')).toBeTruthy();
    expect(client.getQueryData(tripKeys.list('u1'))).toBeUndefined();
  });

  it('keeps the cache while the same user stays signed in', async () => {
    authAs('u1');
    const view = await render(
      <QueryProvider>
        <Probe />
      </QueryProvider>,
    );
    client.setQueryData(tripKeys.list('u1'), ['kept']);
    await act(async () =>
      view.rerender(
        <QueryProvider>
          <Probe />
        </QueryProvider>,
      ),
    );
    expect(client.getQueryData(tripKeys.list('u1'))).toEqual(['kept']);
  });
});

describe('collaboration keys', () => {
  const treeFor = () => (
    <QueryProvider>
      <Probe />
    </QueryProvider>
  );
  const seed = (userId: string) => {
    client.setQueryData(memberKeys.list(userId, 't1'), ['members']);
    client.setQueryData(memberKeys.invitations(userId, 't1', 'PENDING'), ['pending']);
    client.setQueryData(memberKeys.invitations(userId, 't1', 'ALL'), ['all']);
  };

  it('start with the user id, so one account never reads another one', () => {
    expect(memberKeys.list('u1', 't1')).toEqual(['members', 'u1', 'trip', 't1']);
    expect(memberKeys.invitations('u1', 't1', 'ALL')).toEqual([
      'members',
      'u1',
      'trip',
      't1',
      'invitations',
      'ALL',
    ]);
    expect(memberKeys.invitations('u1', 't1', 'ALL')).not.toEqual(
      memberKeys.invitations('u2', 't1', 'ALL'),
    );
    expect(memberKeys.allInvitations('u1', 't1')).toEqual([
      'members',
      'u1',
      'trip',
      't1',
      'invitations',
    ]);
  });

  it('are cleared when the user signs out', async () => {
    authAs('u1');
    const view = await render(treeFor());
    seed('u1');
    expect(client.getQueryCache().getAll()).toHaveLength(4);
    authAs(null);
    await act(async () => view.rerender(treeFor()));
    expect(othersThan('u2')).toHaveLength(0);
    expect(client.getQueryData(memberKeys.invitations('u1', 't1', 'PENDING'))).toBeUndefined();
  });

  it('are cleared when another account signs in on the same device', async () => {
    authAs('u1');
    const view = await render(treeFor());
    seed('u1');
    authAs('u2');
    await act(async () => view.rerender(treeFor()));
    expect(othersThan('u2')).toHaveLength(0);
    expect(client.getQueryData(memberKeys.list('u1', 't1'))).toBeUndefined();
  });
});

describe('invitee inbox keys', () => {
  const treeFor = () => (
    <QueryProvider>
      <Probe />
    </QueryProvider>
  );
  const seed = (userId: string) => {
    client.setQueryData(invitationKeys.mine(userId), ['pending invitation']);
    client.setQueryData(invitationKeys.detail(userId, 'i1'), ['one invitation']);
  };

  it('are cleared when the user signs out', async () => {
    authAs('u1');
    const view = await render(treeFor());
    seed('u1');
    expect(client.getQueryCache().getAll()).toHaveLength(3);
    authAs(null);
    await act(async () => view.rerender(treeFor()));
    expect(client.getQueryCache().getAll()).toHaveLength(0);
    expect(client.getQueryData(invitationKeys.mine('u1'))).toBeUndefined();
  });

  it('are cleared when another account signs in on the same device', async () => {
    authAs('u1');
    const view = await render(treeFor());
    seed('u1');
    authAs('u2');
    await act(async () => view.rerender(treeFor()));
    expect(othersThan('u2')).toHaveLength(0);
    expect(client.getQueryData(invitationKeys.detail('u1', 'i1'))).toBeUndefined();
    expect(client.getQueryData(invitationKeys.mine('u2'))).toBeUndefined();
  });
});

describe('late answers of a previous user', () => {
  const dto = (id: string, name: string): TripDto => ({
    id,
    name,
    destinationCity: 'Lisbon',
    destinationCountry: 'PT',
    startDate: '2027-03-12',
    endDate: '2027-03-18',
    description: null,
    ownerId: 'x',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  });

  type Deferred = {
    userId: string | undefined;
    signal: AbortSignal | undefined;
    resolve: (trips: TripDto[]) => void;
  };
  let requests: Deferred[] = [];

  beforeEach(() => {
    requests = [];
    (listTrips as jest.Mock).mockReset();
    (listTrips as jest.Mock).mockImplementation(
      (signal?: AbortSignal, userId?: string) =>
        new Promise<TripDto[]>((resolve) => requests.push({ userId, signal, resolve })),
    );
  });

  function MyTripsProbe() {
    const { upcoming, past, isLoading } = useTrips();
    const names = [...upcoming, ...past].map((t) => t.name).join(',');
    return <Text>{isLoading ? 'loading' : names || 'empty'}</Text>;
  }
  const tree = () => (
    <QueryProvider>
      <Probe />
      <MyTripsProbe />
    </QueryProvider>
  );
  const cachedTrips = () =>
    client
      .getQueryCache()
      .getAll()
      .filter((q) => q.state.data !== undefined);

  it('a request of user A that finishes after A signed out is dropped, and nothing of it shows for B', async () => {
    authAs('u1');
    const view = await render(tree());
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].userId).toBe('u1');

    authAs(null);
    await act(async () => view.rerender(tree()));
    expect(cachedTrips()).toHaveLength(0);
    // The request was cancelled when the user went away.
    expect(requests[0].signal?.aborted).toBe(true);

    await act(async () => requests[0].resolve([dto('a1', "A's secret trip")]));
    expect(cachedTrips()).toHaveLength(0);
    expect(screen.queryByText(/secret/)).toBeNull();

    // B signs in afterwards: B's own request, B's own cache, nothing of A.
    authAs('u2');
    await act(async () => view.rerender(tree()));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1].userId).toBe('u2');
    expect(screen.queryByText(/secret/)).toBeNull();
    await act(async () => requests[1].resolve([dto('b1', "B's trip")]));
    expect(await screen.findByText("B's trip")).toBeTruthy();
    expect(screen.queryByText(/secret/)).toBeNull();
  });

  it("a request of A that finishes after B signed in directly never reaches B's cache or list", async () => {
    authAs('u1');
    const view = await render(tree());
    await waitFor(() => expect(requests).toHaveLength(1));

    authAs('u2');
    await act(async () => view.rerender(tree()));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[0].signal?.aborted).toBe(true);
    expect(requests[1].signal?.aborted).toBe(false);

    // A's answer arrives first, then B's.
    await act(async () => requests[0].resolve([dto('a1', "A's secret trip")]));
    expect(client.getQueryData(tripKeys.list('u1'))).toBeUndefined();
    expect(client.getQueryData(tripKeys.list('u2'))).toBeUndefined();
    expect(screen.queryByText(/secret/)).toBeNull();
    expect(screen.getByText('loading')).toBeTruthy();

    await act(async () => requests[1].resolve([dto('b1', "B's trip")]));
    expect(await screen.findByText("B's trip")).toBeTruthy();
    expect(client.getQueryData(tripKeys.list('u2'))).toEqual([dto('b1', "B's trip")]);
    expect(client.getQueryData(tripKeys.list('u1'))).toBeUndefined();
    expect(cachedTrips()).toHaveLength(1);
  });

  it('after clear() a late answer of the cleared query does not render', async () => {
    authAs('u1');
    await render(tree());
    await waitFor(() => expect(requests).toHaveLength(1));
    // Same user, but the cache is emptied (what the user change does).
    clearQueryClient(client);
    await act(async () => requests[0].resolve([dto('a1', "A's secret trip")]));
    expect(screen.queryByText(/secret/)).toBeNull();
    expect(client.getQueryData(tripKeys.list('u1'))).toBeUndefined();
  });

  it('cancels running queries and clears the cache on a user change, but not for the same user', async () => {
    authAs('u1');
    const view = await render(tree());
    await waitFor(() => expect(requests).toHaveLength(1));
    const cancel = jest.spyOn(client, 'cancelQueries');
    const clear = jest.spyOn(client, 'clear');

    await act(async () => view.rerender(tree())); // same user
    expect(cancel).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();

    authAs('u2');
    await act(async () => view.rerender(tree()));
    expect(cancel).toHaveBeenCalled();
    expect(clear).toHaveBeenCalled();
  });

  it('a request is only sent for the user whose key it fills', async () => {
    authAs('u1');
    await render(tree());
    await waitFor(() => expect(requests).toHaveLength(1));
    // listTrips is told whom it is for, so apiFetch refuses to send it with anyone else's token.
    expect(requests[0].userId).toBe('u1');
  });
});
