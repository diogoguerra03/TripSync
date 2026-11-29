import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { ApiError } from '@/api/client';
import { transferOwnership, type MemberDto } from '@/api/collaboration';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { getTrip, type TripDto } from '@/api/trips';
import { financeKeys } from '@/features/expenses/financeCache';
import { tripKeys } from '@/features/trips/useTrips';

import { memberKeys } from './memberKeys';
import { useTransferOwnership, type TransferOutcome } from './useTransferOwnership';

/**
 * The account-switch guards of the transfer, at the hook: no screen, dialog, observer or refetch
 * that could hide a missing guard (the dialog layer closes its question on a switch by itself, and
 * a mounted screen would read away a wrong cache write).
 */

let mockUserId = 'user-1';
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: mockUserId } }),
}));
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/collaboration', () => ({ transferOwnership: jest.fn() }));
jest.mock('@/api/trips', () => ({ getTrip: jest.fn() }));

const transferMock = transferOwnership as jest.Mock;
const getMock = getTrip as jest.Mock;

let client = createQueryClient({ retryDelay: 0 });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

beforeEach(() => {
  transferMock.mockReset();
  getMock.mockReset();
  mockUserId = 'user-1';
  client = createQueryClient({ retryDelay: 0 });
});
afterEach(() => clearQueryClient(client));

const trip = (ownerId: string, role: TripDto['role']): TripDto => ({
  id: 't1',
  name: 'Trip',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2099-03-12',
  endDate: '2099-03-16',
  description: null,
  ownerId,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  role,
  memberCount: 3,
});
const member = (userId: string, role: MemberDto['role']): MemberDto => ({
  userId,
  displayName: userId,
  role,
  joinedAt: '2026-01-01T00:00:00Z',
});

const keysOf = (user: string) =>
  [tripKeys.detail(user, 't1'), tripKeys.list(user), memberKeys.list(user, 't1')] as const;

/** Both accounts have the trip cached, each as its owner. */
function seed() {
  for (const user of ['user-1', 'user-2']) {
    const [detail, list, roster] = keysOf(user);
    client.setQueryData(detail, trip(user, 'OWNER'));
    client.setQueryData(list, [trip(user, 'OWNER')]);
    client.setQueryData(roster, [member(user, 'OWNER'), member('user-3', 'MEMBER')]);
  }
}
const entries = (user: string) => keysOf(user).map((key) => client.getQueryData(key));
const invalidated = (user: string) =>
  keysOf(user).map((key) => client.getQueryState(key)?.isInvalidated);

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mount = () => renderHook(() => useTransferOwnership('t1'), { wrapper });
type View = Awaited<ReturnType<typeof mount>>;

async function switchTo(view: View, user: string) {
  mockUserId = user;
  await view.rerender(undefined);
}

async function start(view: View, target = 'user-3') {
  let outcome!: Promise<TransferOutcome>;
  await act(async () => {
    outcome = view.result.current.transfer(target);
  });
  return { outcome };
}

it('a press that belongs to the previous account sends nothing', async () => {
  const view = await mount();
  // What a question opened before the switch still holds.
  const stale = view.result.current.transfer;
  await switchTo(view, 'user-2');

  let outcome!: TransferOutcome;
  await act(async () => {
    outcome = await stale('user-3');
  });

  expect(transferMock).not.toHaveBeenCalled();
  expect(outcome).toEqual({ kind: 'ignored' });
});

it.each([
  ['success', undefined],
  ['refusal', new ApiError('http', 403, 'x')],
  ['lost answer', new ApiError('network', 0, 'x')],
])(
  'a late %s reports nothing and touches only the account that started it',
  async (name, error) => {
    seed();
    const mine = entries('user-2');
    const answer = deferred();
    transferMock.mockReturnValue(answer.promise);
    // By now the stored session is the other account's: the check is refused, as `apiFetch` does.
    getMock.mockRejectedValue(new ApiError('session_changed', 0, 'x'));
    const view = await mount();
    const { outcome } = await start(view);
    await switchTo(view, 'user-2');

    await act(async () => (error ? answer.reject(error) : answer.resolve()));

    await expect(outcome).resolves.toEqual({ kind: 'ignored' });
    entries('user-2').forEach((entry, i) => expect(entry).toBe(mine[i]));
    expect(invalidated('user-2')).toEqual([false, false, false]);
    // The first account's own entries did get the answer.
    expect(invalidated('user-1')).toEqual([true, true, true]);
    expect(entries('user-1')[0]).toMatchObject(
      name === 'success' ? { role: 'MEMBER', ownerId: 'user-3' } : { role: 'OWNER' },
    );
    if (name === 'lost answer') expect(getMock).toHaveBeenCalledWith('t1', undefined, 'user-1');
  },
);

it('a switch during the check after a lost answer reports nothing either', async () => {
  seed();
  const mine = entries('user-2');
  transferMock.mockRejectedValue(new ApiError('network', 0, 'x'));
  let checked!: (value: TripDto) => void;
  getMock.mockReturnValue(new Promise<TripDto>((resolve) => (checked = resolve)));
  const view = await mount();
  const { outcome } = await start(view);
  await switchTo(view, 'user-2');

  await act(async () => checked(trip('user-3', 'MEMBER')));

  await expect(outcome).resolves.toEqual({ kind: 'ignored' });
  entries('user-2').forEach((entry, i) => expect(entry).toBe(mine[i]));
  expect(invalidated('user-2')).toEqual([false, false, false]);
});

it('a switch during a check that finds no transfer still writes only for the first account', async () => {
  seed();
  const mine = entries('user-2');
  transferMock.mockRejectedValue(new ApiError('network', 0, 'x'));
  let checked!: (value: TripDto) => void;
  getMock.mockReturnValue(new Promise<TripDto>((resolve) => (checked = resolve)));
  const view = await mount();
  const { outcome } = await start(view);
  expect(getMock).toHaveBeenCalledTimes(1);
  await switchTo(view, 'user-2');

  await act(async () => checked({ ...trip('user-1', 'OWNER'), name: 'Renamed' }));

  await expect(outcome).resolves.toEqual({ kind: 'ignored' });
  expect(entries('user-1')[0]).toMatchObject({ name: 'Renamed' });
  entries('user-2').forEach((entry, i) => expect(entry).toBe(mine[i]));
  expect(invalidated('user-2')).toEqual([false, false, false]);
});

it('a read already under way cannot bring the old role back after the transfer', async () => {
  seed();
  transferMock.mockResolvedValue(undefined);
  let late!: (value: TripDto) => void;
  const [detail] = keysOf('user-1');
  const reading = client
    .fetchQuery({
      queryKey: detail,
      queryFn: () => new Promise<TripDto>((resolve) => (late = resolve)),
      staleTime: 0,
    })
    .catch(() => {});
  const view = await mount();

  const { outcome } = await start(view);
  await expect(outcome).resolves.toEqual({ kind: 'transferred' });
  await act(async () => {
    late(trip('user-1', 'OWNER'));
    await reading;
  });

  expect(client.getQueryData<TripDto>(detail)).toMatchObject({ role: 'MEMBER' });
});

it('running state is per account and an old answer does not release the new request', async () => {
  const first = deferred();
  const second = deferred();
  transferMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const view = await mount();
  const a = await start(view, 'm1');
  expect(view.result.current.transferring).toBe('m1');

  await switchTo(view, 'user-2');
  expect(view.result.current.transferring).toBeNull();
  expect(view.result.current.isRunning()).toBe(false);
  const b = await start(view, 'm2');
  expect(transferMock).toHaveBeenCalledTimes(2);

  await act(async () => first.resolve());
  await expect(a.outcome).resolves.toEqual({ kind: 'ignored' });
  expect(view.result.current.transferring).toBe('m2');
  expect(view.result.current.isRunning()).toBe(true);
  const again = await start(view, 'm2');
  await expect(again.outcome).resolves.toEqual({ kind: 'ignored' });
  expect(transferMock).toHaveBeenCalledTimes(2);

  await act(async () => second.resolve());
  await expect(b.outcome).resolves.toEqual({ kind: 'transferred' });
});

it.each([
  ['the target owns it', trip('user-3', 'MEMBER'), { kind: 'transferred' }],
  ['it is still mine', trip('user-1', 'OWNER'), { kind: 'uncertain', stillOwner: true }],
  ['someone else owns it', trip('user-9', 'MEMBER'), { kind: 'uncertain', stillOwner: false }],
])('after a lost answer, when the check says %s', async (_, checked, expected) => {
  seed();
  transferMock.mockRejectedValue(new ApiError('timeout', 0, 'x'));
  getMock.mockResolvedValue(checked);
  const view = await mount();

  const { outcome } = await start(view);

  await expect(outcome).resolves.toEqual(expected);
  expect(entries('user-1')[0]).toMatchObject({ role: checked.role, ownerId: checked.ownerId });
  expect(transferMock).toHaveBeenCalledTimes(1);
});

it.each([['session_expired'], ['session_changed']] as const)(
  '%s is a confirmed failure: nothing was sent, nothing is checked',
  async (kind) => {
    const error = new ApiError(kind, 0, 'x');
    transferMock.mockRejectedValue(error);
    const view = await mount();

    const { outcome } = await start(view);

    await expect(outcome).resolves.toEqual({ kind: 'failed', error });
    expect(getMock).not.toHaveBeenCalled();
  },
);

it('has the money read again: who may change expenses follows the roles', async () => {
  seed();
  const key = financeKeys.trip('user-1', 't1');
  client.setQueryData(key, { expenses: [] });
  transferMock.mockResolvedValue(undefined);
  const view = await mount();

  const { outcome } = await start(view);
  await act(async () => {
    await outcome;
  });

  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
});
