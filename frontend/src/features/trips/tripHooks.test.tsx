import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { ApiError } from '@/api/client';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { deleteTrip, getTrip, updateTrip, type TripDto } from '@/api/trips';

import { useDeleteTrip } from './useDeleteTrip';
import { useTrip } from './useTrip';
import { tripKeys } from './useTrips';
import { useUpdateTrip } from './useUpdateTrip';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/api/trips', () => ({
  getTrip: jest.fn(),
  updateTrip: jest.fn(),
  deleteTrip: jest.fn(),
}));
let mockAuth: { user: { id: string } | null; status: string } = {
  user: { id: 'u1' },
  status: 'signedIn',
};
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

const getMock = getTrip as jest.Mock;
const updateMock = updateTrip as jest.Mock;
const deleteMock = deleteTrip as jest.Mock;

const dto = (id: string, owner = 'u1', extra: Partial<TripDto> = {}): TripDto => ({
  id,
  name: `Trip ${id}`,
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2027-03-12',
  endDate: '2027-03-18',
  description: null,
  ownerId: owner,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...extra,
});
const A = dto('a');
const B = dto('b');
const http = (status: number) => new ApiError('http', status, 'x');
const net = () => new ApiError('network', 0, 'x');

let client = createQueryClient({ retryDelay: 0 });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

beforeEach(() => {
  jest.resetAllMocks();
  mockAuth = { user: { id: 'u1' }, status: 'signedIn' };
  client = createQueryClient({ retryDelay: 0 });
  client.setQueryData(tripKeys.list('u1'), [A, B]);
  client.setQueryData(tripKeys.detail('u1', 'a'), A);
});
afterEach(() => clearQueryClient(client));

describe('useTrip', () => {
  it('starts from the list cache of the same user and does not fetch while it is fresh', async () => {
    const { result } = await renderHook(() => useTrip('b'), { wrapper });
    expect(result.current.trip).toEqual(B);
    expect(result.current.isLoading).toBe(false);
    expect(getMock).not.toHaveBeenCalled();
  });

  it('never reads another user list: it fetches instead', async () => {
    mockAuth = { user: { id: 'u2' }, status: 'signedIn' };
    // Held: an answer given at once can arrive before `renderHook` returns, and then there is no
    // loading state left to look at.
    let answer!: (trip: TripDto) => void;
    getMock.mockReturnValue(new Promise<TripDto>((resolve) => (answer = resolve)));
    const owners: (string | undefined)[] = [];
    const { result } = await renderHook(
      () => {
        const trip = useTrip('b');
        owners.push(trip.trip?.ownerId);
        return trip;
      },
      { wrapper },
    );
    expect(result.current.trip).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    await act(async () => answer(dto('b', 'u2')));
    await waitFor(() => expect(result.current.trip?.ownerId).toBe('u2'));
    // Not in any render, not even briefly, was there another user's copy.
    expect(owners.filter((owner) => owner !== undefined && owner !== 'u2')).toEqual([]);
    expect(getMock).toHaveBeenCalledWith('b', expect.anything(), 'u2');
  });

  it('does not seed from a list that was marked invalid', async () => {
    await client.invalidateQueries({ queryKey: tripKeys.list('u1'), refetchType: 'none' });
    let answer!: (trip: TripDto) => void;
    getMock.mockReturnValue(new Promise<TripDto>((resolve) => (answer = resolve)));
    const { result } = await renderHook(() => useTrip('b'), { wrapper });
    expect(result.current.trip).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    await act(async () => answer(B));
    await waitFor(() => expect(result.current.trip).toEqual(B));
  });

  it('seeds an old list entry as stale: it refreshes, and a failed refresh keeps the trip', async () => {
    client.setQueryData(tripKeys.list('u1'), [A, B], { updatedAt: Date.now() - 120_000 });
    getMock.mockRejectedValue(http(500));
    const { result } = await renderHook(() => useTrip('b'), { wrapper });
    expect(result.current.trip).toEqual(B);
    await waitFor(() => expect(result.current.refreshFailed).toBe(true));
    expect(result.current.trip).toEqual(B);
    expect(result.current.unavailable).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it.each([404, 400])('a %i means unavailable, even over cached content', async (status) => {
    client.setQueryData(tripKeys.list('u1'), [A, B], { updatedAt: Date.now() - 120_000 });
    getMock.mockRejectedValue(http(status));
    const { result } = await renderHook(() => useTrip('b'), { wrapper });
    await waitFor(() => expect(result.current.unavailable).toBe(true));
    expect(result.current.trip).toBeUndefined();
    expect(result.current.refreshFailed).toBe(false);
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it('reports an error only when there is nothing to show', async () => {
    getMock.mockRejectedValue(http(500));
    const { result } = await renderHook(() => useTrip('zzz'), { wrapper });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.trip).toBeUndefined();
    expect(result.current.unavailable).toBe(false);
  });

  it('enabled: false sends nothing', async () => {
    await renderHook(() => useTrip('zzz', { enabled: false }), { wrapper });
    expect(getMock).not.toHaveBeenCalled();
  });
});

describe('useUpdateTrip', () => {
  it('puts the answer into the detail entry and the list, and invalidates the list', async () => {
    const saved = dto('a', 'u1', { name: 'Renamed', startDate: '2027-01-01' });
    updateMock.mockResolvedValue(saved);
    const { result } = await renderHook(() => useUpdateTrip('a'), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ name: 'Renamed' });
    });
    expect(updateMock).toHaveBeenCalledWith('a', { name: 'Renamed' }, undefined, 'u1');
    expect(client.getQueryData(tripKeys.detail('u1', 'a'))).toEqual(saved);
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([saved, B]);
    expect(client.getQueryState(tripKeys.list('u1'))?.isInvalidated).toBe(true);
  });

  it('is never retried by the mutation', async () => {
    updateMock.mockRejectedValue(net());
    const { result } = await renderHook(() => useUpdateTrip('a'), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ name: 'x' }).catch(() => {});
    });
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('an uncertain outcome marks everything of the user invalid without refetching', async () => {
    updateMock.mockRejectedValue(http(503));
    const { result } = await renderHook(() => useUpdateTrip('a'), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ name: 'x' }).catch(() => {});
    });
    expect(client.getQueryState(tripKeys.detail('u1', 'a'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(tripKeys.list('u1'))?.isInvalidated).toBe(true);
    expect(getMock).not.toHaveBeenCalled();
    // The cached trip is untouched: nothing was assumed.
    expect(client.getQueryData(tripKeys.detail('u1', 'a'))).toEqual(A);
  });

  it('a definitive 400 changes nothing', async () => {
    updateMock.mockRejectedValue(http(400));
    const { result } = await renderHook(() => useUpdateTrip('a'), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ name: 'x' }).catch(() => {});
    });
    expect(client.getQueryState(tripKeys.list('u1'))?.isInvalidated).toBe(false);
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([A, B]);
  });

  it('a 404 takes the trip out of the list and invalidates its detail entry', async () => {
    updateMock.mockRejectedValue(http(404));
    const { result } = await renderHook(() => useUpdateTrip('a'), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ name: 'x' }).catch(() => {});
    });
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([B]);
    expect(client.getQueryState(tripKeys.detail('u1', 'a'))?.isInvalidated).toBe(true);
  });

  it('an answer that arrives after the account changed only touches the first user entries', async () => {
    // u2 has its own entries for the same trip id.
    const theirs = dto('a', 'u2', { name: 'Theirs' });
    client.setQueryData(tripKeys.list('u2'), [theirs]);
    client.setQueryData(tripKeys.detail('u2', 'a'), theirs);
    let answer!: (trip: TripDto) => void;
    updateMock.mockReturnValue(new Promise<TripDto>((resolve) => (answer = resolve)));

    const { result, rerender } = await renderHook(() => useUpdateTrip('a'), { wrapper });
    let pending!: Promise<TripDto>;
    await act(async () => {
      pending = result.current.mutateAsync({ name: 'Mine' });
    });
    // Another account signs in while the request runs.
    mockAuth = { user: { id: 'u2' }, status: 'signedIn' };
    await rerender({});
    await act(async () => {
      answer(dto('a', 'u1', { name: 'Mine' }));
      await pending;
    });

    expect(client.getQueryData(tripKeys.detail('u2', 'a'))).toEqual(theirs);
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u2'))).toEqual([theirs]);
    expect(client.getQueryState(tripKeys.list('u2'))?.isInvalidated).toBe(false);
    expect((client.getQueryData(tripKeys.detail('u1', 'a')) as TripDto).name).toBe('Mine');
    // The request was bound to the user who started it.
    expect(updateMock).toHaveBeenCalledWith('a', { name: 'Mine' }, undefined, 'u1');
  });

  it('writes nothing when the first user cache is already gone (no entry is created)', async () => {
    let answer!: (trip: TripDto) => void;
    updateMock.mockReturnValue(new Promise<TripDto>((resolve) => (answer = resolve)));
    const { result } = await renderHook(() => useUpdateTrip('a'), { wrapper });
    let pending!: Promise<TripDto>;
    await act(async () => {
      pending = result.current.mutateAsync({ name: 'Mine' });
    });
    client.getQueryCache().clear(); // sign-out empties the query cache
    await act(async () => {
      answer(dto('a', 'u1', { name: 'Mine' }));
      await pending.catch(() => {});
    });
    expect(client.getQueryData(tripKeys.detail('u1', 'a'))).toBeUndefined();
    expect(client.getQueryData(tripKeys.list('u1'))).toBeUndefined();
  });

  it('reload makes one GET bound to the user and refreshes the caches', async () => {
    const server = dto('a', 'u1', { name: 'Server side' });
    getMock.mockResolvedValue(server);
    const { result } = await renderHook(() => useUpdateTrip('a'), { wrapper });
    await act(async () => {
      await expect(result.current.reload()).resolves.toEqual(server);
    });
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(getMock).toHaveBeenCalledWith('a', undefined, 'u1');
    expect(client.getQueryData(tripKeys.detail('u1', 'a'))).toEqual(server);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('reload that gets a 404 drops the trip from the list', async () => {
    getMock.mockRejectedValue(http(404));
    const { result } = await renderHook(() => useUpdateTrip('a'), { wrapper });
    await act(async () => {
      await result.current.reload().catch(() => {});
    });
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([B]);
  });
});

describe('useDeleteTrip', () => {
  it('a 204 is the only proof of deletion: list updated, detail kept until forget()', async () => {
    deleteMock.mockResolvedValue(undefined);
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let outcome;
    await act(async () => {
      outcome = await result.current.remove();
    });
    expect(outcome).toEqual({ kind: 'deleted' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(deleteMock).toHaveBeenCalledWith('a', undefined, 'u1');
    expect(getMock).not.toHaveBeenCalled();
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([B]);
    expect(client.getQueryState(tripKeys.list('u1'))?.isInvalidated).toBe(true);
    expect(client.getQueryData(tripKeys.detail('u1', 'a'))).toEqual(A);

    await act(async () => result.current.forget());
    expect(client.getQueryData(tripKeys.detail('u1', 'a'))).toBeUndefined();
    expect(client.getQueryState(tripKeys.detail('u1', 'a'))).toBeUndefined();
  });

  it('a 404 is "unavailable", not "deleted"; no verification is needed', async () => {
    deleteMock.mockRejectedValue(http(404));
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let outcome;
    await act(async () => {
      outcome = await result.current.remove();
    });
    expect(outcome).toEqual({ kind: 'unavailable' });
    expect(getMock).not.toHaveBeenCalled();
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([B]);
  });

  it('a definitive refusal (403) is a failure: nothing verified, nothing dropped', async () => {
    const error = http(403);
    deleteMock.mockRejectedValue(error);
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let outcome;
    await act(async () => {
      outcome = await result.current.remove();
    });
    expect(outcome).toEqual({ kind: 'failed', error });
    expect(getMock).not.toHaveBeenCalled();
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([A, B]);
  });

  it.each([
    ['network', net()],
    ['timeout', new ApiError('timeout', 0, 'x')],
    ['5xx', http(502)],
    ['invalid_response', new ApiError('invalid_response', 200, 'x')],
  ])('an uncertain %s verifies with exactly one GET: 404 means unavailable', async (_n, error) => {
    deleteMock.mockRejectedValue(error);
    getMock.mockRejectedValue(http(404));
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let outcome;
    await act(async () => {
      outcome = await result.current.remove();
    });
    expect(outcome).toEqual({ kind: 'unavailable' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(getMock).toHaveBeenCalledWith('a', undefined, 'u1');
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([B]);
  });

  it('an uncertain delete whose check finds the trip: still there, nothing dropped', async () => {
    deleteMock.mockRejectedValue(net());
    getMock.mockResolvedValue(A);
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let outcome;
    await act(async () => {
      outcome = await result.current.remove();
    });
    expect(outcome).toEqual({ kind: 'accessible' });
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([A, B]);
    await waitFor(() => expect(result.current.status).toBe('accessible'));
  });

  it('when the check fails too the outcome is unknown, and check() repeats only the GET', async () => {
    deleteMock.mockRejectedValue(net());
    getMock.mockRejectedValue(net());
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let outcome;
    await act(async () => {
      outcome = await result.current.remove();
    });
    expect(outcome).toEqual({ kind: 'unknown' });
    await waitFor(() => expect(result.current.status).toBe('unknown'));
    expect(client.getQueryState(tripKeys.list('u1'))?.isInvalidated).toBe(true);

    getMock.mockRejectedValue(http(500));
    await act(async () => {
      outcome = await result.current.check();
    });
    expect(outcome).toEqual({ kind: 'unknown' });

    getMock.mockResolvedValue(A);
    await act(async () => {
      outcome = await result.current.check();
    });
    expect(outcome).toEqual({ kind: 'accessible' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(getMock).toHaveBeenCalledTimes(3);
  });

  it('check() that gets a 404 reports unavailable and drops the trip', async () => {
    deleteMock.mockRejectedValue(net());
    getMock.mockRejectedValueOnce(net()).mockRejectedValueOnce(http(404));
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    await act(async () => {
      await result.current.remove();
    });
    let outcome;
    await act(async () => {
      outcome = await result.current.check();
    });
    expect(outcome).toEqual({ kind: 'unavailable' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([B]);
  });

  it('a second remove() while one runs is ignored: one DELETE', async () => {
    let finish!: () => void;
    deleteMock.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let first!: Promise<unknown>;
    let second!: Promise<unknown>;
    let check!: Promise<unknown>;
    await act(async () => {
      first = result.current.remove();
      second = result.current.remove(); // same tick: state has not even re-rendered
      check = result.current.check();
    });
    expect(await second).toEqual({ kind: 'ignored' });
    expect(await check).toEqual({ kind: 'ignored' });
    await waitFor(() => expect(result.current.status).toBe('deleting'));
    expect(result.current.busy).toBe(true);
    await act(async () => {
      finish();
      expect(await first).toEqual({ kind: 'deleted' });
    });
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(getMock).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.busy).toBe(false));
  });

  it('is never retried automatically', async () => {
    deleteMock.mockRejectedValue(net());
    getMock.mockRejectedValue(net());
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    await act(async () => {
      await result.current.remove();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it('a result that arrives after the account changed is ignored and touches only the first user', async () => {
    const theirs = dto('a', 'u2');
    client.setQueryData(tripKeys.list('u2'), [theirs]);
    let finish!: () => void;
    deleteMock.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const { result, rerender } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = result.current.remove();
    });
    mockAuth = { user: { id: 'u2' }, status: 'signedIn' };
    await rerender({});
    await act(async () => {
      finish();
      expect(await pending).toEqual({ kind: 'ignored' });
    });
    expect(deleteMock).toHaveBeenCalledWith('a', undefined, 'u1');
    expect(client.getQueryData<TripDto[]>(tripKeys.list('u2'))).toEqual([theirs]);
    expect(client.getQueryState(tripKeys.list('u2'))?.isInvalidated).toBe(false);
  });
});

describe('useTrip verification', () => {
  it('verify: asks the server even though the list copy is fresh, and is verified only after the answer', async () => {
    let answer!: (trip: TripDto) => void;
    getMock.mockReturnValue(new Promise<TripDto>((resolve) => (answer = resolve)));
    const { result } = await renderHook(() => useTrip('b', { verify: true }), { wrapper });
    expect(result.current.trip).toEqual(B); // shown at once, from the list
    expect(result.current.verified).toBe(false);
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));
    await act(async () => answer({ ...B, name: 'Fresh' }));
    await waitFor(() => expect(result.current.verified).toBe(true));
    expect(result.current.trip?.name).toBe('Fresh');
  });

  it('without verify a fresh list copy is enough and nothing is requested (and it is not verified)', async () => {
    const { result } = await renderHook(() => useTrip('b'), { wrapper });
    expect(getMock).not.toHaveBeenCalled();
    expect(result.current.verified).toBe(false);
  });

  it('a detail entry left by an earlier visit is not verified either: the screen asks again', async () => {
    let answer!: (trip: TripDto) => void;
    getMock.mockReturnValue(new Promise<TripDto>((resolve) => (answer = resolve)));
    const { result } = await renderHook(() => useTrip('a', { verify: true }), { wrapper });
    expect(result.current.verified).toBe(false);
    await act(async () => answer(A));
    await waitFor(() => expect(result.current.verified).toBe(true));
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it('a failed check keeps the trip, reports a failed refresh and stays unverified; Retry verifies', async () => {
    getMock.mockRejectedValueOnce(http(500));
    const { result } = await renderHook(() => useTrip('b', { verify: true }), { wrapper });
    await waitFor(() => expect(result.current.refreshFailed).toBe(true));
    expect(result.current.trip).toEqual(B);
    expect(result.current.verified).toBe(false);
    getMock.mockResolvedValue(B);
    await act(async () => result.current.refetch());
    await waitFor(() => expect(result.current.verified).toBe(true));
    expect(result.current.refreshFailed).toBe(false);
  });

  it.each([404, 400])(
    'a %i is unavailable, never verified, and takes the trip out of the list',
    async (status) => {
      getMock.mockRejectedValue(http(status));
      const { result } = await renderHook(() => useTrip('b', { verify: true }), { wrapper });
      await waitFor(() => expect(result.current.unavailable).toBe(true));
      expect(result.current.verified).toBe(false);
      expect(result.current.trip).toBeUndefined();
      expect(client.getQueryData<TripDto[]>(tripKeys.list('u1'))).toEqual([A]);
      expect(client.getQueryState(tripKeys.list('u1'))?.isInvalidated).toBe(true);
    },
  );
});

describe('a missing identity refuses the operation in the hook itself', () => {
  beforeEach(() => {
    mockAuth = { user: null, status: 'signedOut' };
  });

  it('useDeleteTrip: remove and check send nothing and report a session failure', async () => {
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let removed;
    let checked;
    await act(async () => {
      removed = await result.current.remove();
      checked = await result.current.check();
    });
    expect(removed).toMatchObject({ kind: 'failed', error: { kind: 'session_expired' } });
    expect(checked).toMatchObject({ kind: 'failed', error: { kind: 'session_expired' } });
    expect(deleteMock).not.toHaveBeenCalled();
    expect(getMock).not.toHaveBeenCalled();
    expect(result.current.status).toBeNull();
  });

  it('useUpdateTrip: mutateAsync and reload send nothing and fail with a session error', async () => {
    const { result } = await renderHook(() => useUpdateTrip('a'), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ name: 'x' })).rejects.toMatchObject({
        kind: 'session_expired',
      });
      await expect(result.current.reload()).rejects.toMatchObject({ kind: 'session_expired' });
    });
    expect(updateMock).not.toHaveBeenCalled();
    expect(getMock).not.toHaveBeenCalled();
  });
});

describe('useDeleteTrip: the state of an uncertain delete is user-scoped and survives the screen', () => {
  async function leaveUnknown(id = 'a') {
    deleteMock.mockRejectedValue(net());
    getMock.mockRejectedValue(net());
    const first = await renderHook(() => useDeleteTrip(id), { wrapper });
    await act(async () => {
      await first.result.current.remove();
    });
    return first;
  }

  it('a second hook instance (the page came back) sees the state, and cannot start another DELETE', async () => {
    const first = await leaveUnknown();
    await first.unmount();
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('unknown'));
    // Only the GET is ever repeated.
    getMock.mockResolvedValue(A);
    await act(async () => {
      expect(await result.current.check()).toEqual({ kind: 'accessible' });
    });
    await waitFor(() => expect(result.current.status).toBe('accessible'));
    expect(deleteMock).toHaveBeenCalledTimes(1);
    // "Keep using this trip" clears it, without any request.
    getMock.mockClear();
    await act(async () => result.current.dismiss());
    await waitFor(() => expect(result.current.status).toBeNull());
    expect(getMock).not.toHaveBeenCalled();
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('a request that finishes after the hook unmounted still records its result for the same user', async () => {
    let fail!: (e: unknown) => void;
    deleteMock.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    getMock.mockRejectedValue(net());
    const first = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = first.result.current.remove();
    });
    await first.unmount();
    // Another instance cannot start a second DELETE while the first one runs.
    const second = await renderHook(() => useDeleteTrip('a'), { wrapper });
    await act(async () => {
      expect(await second.result.current.remove()).toEqual({ kind: 'ignored' });
    });
    await act(async () => {
      fail(net());
      expect(await pending).toEqual({ kind: 'unknown' });
    });
    await waitFor(() => expect(second.result.current.status).toBe('unknown'));
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('after sign-out cleared the cache a late result is ignored and nothing is brought back', async () => {
    let fail!: (e: unknown) => void;
    deleteMock.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    getMock.mockRejectedValue(net());
    const { result, unmount } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = result.current.remove();
    });
    await unmount();
    clearQueryClient(client); // sign-out empties everything
    await act(async () => {
      fail(net());
      expect(await pending).toEqual({ kind: 'ignored' });
    });
    expect(client.getQueryData(tripKeys.deleteStatus('u1', 'a'))).toBeUndefined();
    expect(client.getQueryData(tripKeys.list('u1'))).toBeUndefined();
  });

  it('another account never sees the state: its key is different', async () => {
    await leaveUnknown();
    mockAuth = { user: { id: 'u2' }, status: 'signedIn' };
    const { result } = await renderHook(() => useDeleteTrip('a'), { wrapper });
    expect(result.current.status).toBeNull();
    expect(client.getQueryData(tripKeys.deleteStatus('u2', 'a'))).toBeUndefined();
  });
});
