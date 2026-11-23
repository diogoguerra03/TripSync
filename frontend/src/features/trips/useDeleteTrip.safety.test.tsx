import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { ApiError } from '@/api/client';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { deleteTrip, getTrip, type TripDto } from '@/api/trips';

import { dropFromList, putTrip } from './tripCache';
import { useDeleteTrip, type DeleteOutcome } from './useDeleteTrip';
import { tripKeys } from './useTrips';

/**
 * A busy state (`deleting` / `verifying`, or the "started" ref) must never outlive the operation,
 * whatever throws, and a DELETE that may have gone out never gets a second one.
 */

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/api/trips', () => ({ getTrip: jest.fn(), deleteTrip: jest.fn() }));
jest.mock('./tripCache', () => {
  const actual = jest.requireActual('./tripCache');
  return {
    ...actual,
    putTrip: jest.fn(actual.putTrip),
    dropFromList: jest.fn(actual.dropFromList),
  };
});
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'u1' }, status: 'signedIn' }),
}));

const getMock = getTrip as jest.Mock;
const deleteMock = deleteTrip as jest.Mock;
const putMock = putTrip as jest.Mock;
const dropMock = dropFromList as jest.Mock;

const A: TripDto = {
  id: 'a',
  name: 'Trip a',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2027-03-12',
  endDate: '2027-03-18',
  description: null,
  ownerId: 'u1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};
const net = () => new ApiError('network', 0, 'x');
const http = (status: number) => new ApiError('http', status, 'x');
const boom = () => new Error('boom');
const throwBoom = () => {
  throw boom();
};

let client = createQueryClient({ retryDelay: 0 });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

const stored = () => client.getQueryData(tripKeys.deleteStatus('u1', 'a'));
const isBusy = () => stored() === 'deleting' || stored() === 'verifying';

beforeEach(() => {
  const cache = jest.requireActual('./tripCache');
  [getMock, deleteMock].forEach((mock) => mock.mockReset());
  putMock.mockReset().mockImplementation(cache.putTrip);
  dropMock.mockReset().mockImplementation(cache.dropFromList);
  client = createQueryClient({ retryDelay: 0 });
  client.setQueryData(tripKeys.list('u1'), [A]);
  client.setQueryData(tripKeys.detail('u1', 'a'), A);
});
afterEach(() => {
  jest.restoreAllMocks();
  clearQueryClient(client);
});

async function setup() {
  const view = await renderHook(() => useDeleteTrip('a'), { wrapper });
  const call = async (name: 'remove' | 'check') => {
    let outcome: DeleteOutcome | undefined;
    await act(async () => {
      outcome = await view.result.current[name]();
    });
    return outcome;
  };
  return { ...view, call };
}

describe('cache bookkeeping that throws does not change the outcome or leave a busy state', () => {
  it('204 and the list update throws: still deleted, nothing busy', async () => {
    deleteMock.mockResolvedValue(undefined);
    dropMock.mockImplementation(throwBoom);
    const { call, result } = await setup();
    expect(await call('remove')).toEqual({ kind: 'deleted' });
    expect(isBusy()).toBe(false);
    await waitFor(() => expect(result.current.busy).toBe(false));
  });

  it('404 on the DELETE and the list update throws: still unavailable, nothing busy', async () => {
    deleteMock.mockRejectedValue(http(404));
    dropMock.mockImplementation(throwBoom);
    const { call } = await setup();
    expect(await call('remove')).toEqual({ kind: 'unavailable' });
    expect(isBusy()).toBe(false);
  });

  it('the check reads the trip and the cache write throws: still accessible', async () => {
    deleteMock.mockRejectedValue(net());
    getMock.mockResolvedValue(A);
    putMock.mockImplementation(throwBoom);
    const { call, result } = await setup();
    expect(await call('remove')).toEqual({ kind: 'accessible' });
    expect(stored()).toBe('accessible');
    await waitFor(() => expect(result.current.status).toBe('accessible'));
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('the check finds 404 and the list update throws: unavailable', async () => {
    deleteMock.mockRejectedValue(net());
    getMock.mockRejectedValue(http(404));
    dropMock.mockImplementation(throwBoom);
    const { call } = await setup();
    expect(await call('remove')).toEqual({ kind: 'unavailable' });
    expect(isBusy()).toBe(false);
  });

  it('the check fails and the invalidation throws, then rejects: unknown, GET only afterwards', async () => {
    deleteMock.mockRejectedValue(net());
    getMock.mockRejectedValue(net());
    const invalidate = jest.spyOn(client, 'invalidateQueries').mockImplementation(throwBoom);
    const { call, result } = await setup();
    expect(await call('remove')).toEqual({ kind: 'unknown' });
    await waitFor(() => expect(result.current.status).toBe('unknown'));
    invalidate.mockImplementation(() => Promise.reject(boom()));
    expect(await call('check')).toEqual({ kind: 'unknown' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });
});

describe('an exception from anywhere else ends the operation', () => {
  /** Makes writing `status` to the entry throw, once. */
  function failWriting(status: string, skip = 0) {
    const original = client.setQueryData.bind(client) as (k: unknown, d: unknown) => unknown;
    let seen = 0;
    jest.spyOn(client, 'setQueryData').mockImplementation(((key: unknown, data: unknown) => {
      if (data === status && seen++ === skip) throw boom();
      return original(key, data);
    }) as never);
  }

  it('the DELETE went out and writing "verifying" throws: unknown, never a second DELETE', async () => {
    deleteMock.mockRejectedValue(net());
    getMock.mockResolvedValue(A);
    failWriting('verifying');
    const { call, result } = await setup();
    expect(await call('remove')).toEqual({ kind: 'unknown' });
    expect(stored()).toBe('unknown');
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(getMock).not.toHaveBeenCalled(); // the check never started
    // A new remove() is refused (the DELETE may have been sent); only the GET can follow.
    expect(await call('remove')).toEqual({ kind: 'ignored' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(await call('check')).toEqual({ kind: 'accessible' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('writing "deleting" throws before anything was sent: failed, released, and it can be tried again', async () => {
    deleteMock.mockResolvedValue(undefined);
    failWriting('deleting');
    const { call, result } = await setup();
    const outcome = await call('remove');
    expect(outcome?.kind).toBe('failed');
    expect(deleteMock).not.toHaveBeenCalled();
    expect(isBusy()).toBe(false);
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(await call('remove')).toEqual({ kind: 'deleted' }); // the started flag was released
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('writing the final status throws after a 204: reported as unknown, not left busy, no second DELETE', async () => {
    deleteMock.mockResolvedValue(undefined);
    failWriting('idle');
    const { call } = await setup();
    const outcome = await call('remove');
    expect(outcome?.kind).toBe('unknown');
    expect(isBusy()).toBe(false);
    expect(stored()).toBe('unknown');
    expect(await call('remove')).toEqual({ kind: 'ignored' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('check(): writing "verifying" throws: stays unknown, released, and a later check works', async () => {
    deleteMock.mockRejectedValue(net());
    getMock.mockRejectedValue(net());
    const { call, result } = await setup();
    expect(await call('remove')).toEqual({ kind: 'unknown' });
    failWriting('verifying');
    getMock.mockResolvedValue(A);
    expect(await call('check')).toEqual({ kind: 'unknown' });
    expect(isBusy()).toBe(false);
    await waitFor(() => expect(result.current.status).toBe('unknown'));
    expect(await call('check')).toEqual({ kind: 'accessible' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('a request layer that throws something that is not an ApiError: the DELETE may be out, so only a GET follows', async () => {
    deleteMock.mockRejectedValue(boom());
    getMock.mockRejectedValue(net());
    const { call, result } = await setup();
    expect(await call('remove')).toEqual({ kind: 'unknown' });
    await waitFor(() => expect(result.current.status).toBe('unknown'));
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(await call('remove')).toEqual({ kind: 'ignored' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('a DELETE that throws synchronously is treated the same way', async () => {
    deleteMock.mockImplementation(throwBoom);
    getMock.mockResolvedValue(A);
    const { call } = await setup();
    expect(await call('remove')).toEqual({ kind: 'accessible' });
    expect(isBusy()).toBe(false);
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });
});

describe('duplicate protection is intact', () => {
  it('a second remove() while the first runs is ignored', async () => {
    let finish!: () => void;
    deleteMock.mockReturnValue(new Promise<void>((r) => (finish = r)));
    const { result } = await setup();
    let first!: Promise<DeleteOutcome>;
    let second!: DeleteOutcome;
    await act(async () => {
      first = result.current.remove();
      second = await result.current.remove();
    });
    expect(second).toEqual({ kind: 'ignored' });
    await act(async () => {
      finish();
      await first;
    });
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('after an uncertain result remove() is refused until the state is dismissed', async () => {
    deleteMock.mockRejectedValue(net());
    getMock.mockRejectedValue(net());
    const { call, result } = await setup();
    await call('remove');
    expect(await call('remove')).toEqual({ kind: 'ignored' });
    expect(deleteMock).toHaveBeenCalledTimes(1);
    await act(async () => result.current.dismiss());
    deleteMock.mockResolvedValue(undefined);
    expect(await call('remove')).toEqual({ kind: 'deleted' });
    expect(deleteMock).toHaveBeenCalledTimes(2); // a new, deliberate attempt after "Keep using this trip"
  });
});
