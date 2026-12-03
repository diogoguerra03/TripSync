/** The cache edits, and the places elsewhere in the app that must keep the bookings right. */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { createActivity, deleteActivity, updateActivity } from '@/api/activities';
import { removeMember, transferOwnership } from '@/api/collaboration';
import { ApiError } from '@/api/client';
import { createExpense, deleteExpense, updateExpense } from '@/api/finance';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { useActivityWrites } from '@/features/itinerary/useActivityWrites';
import { useFinanceWrites } from '@/features/expenses/useFinanceWrites';
import { afterAccepted } from '@/features/invitations/invitationCache';
import { useRemoveMember } from '@/features/members/useRemoveMember';
import { useTransferOwnership } from '@/features/members/useTransferOwnership';
import { dropFromList } from '@/features/trips/tripCache';
import { useDeleteTrip } from '@/features/trips/useDeleteTrip';
import { useLeaveTrip } from '@/features/trips/useLeaveTrip';

import {
  bookingKeys,
  bookingWriteKeys,
  dropBookings,
  markBookingsStale,
  putBooking,
  removeBooking,
  targets,
} from './bookingCache';
import { booking } from './testServer';
import type { BookingDto } from '@/api/bookings';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'u1' } }),
}));
jest.mock('@/api/collaboration', () => ({
  removeMember: jest.fn(async () => undefined),
  transferOwnership: jest.fn(async () => undefined),
  leaveTrip: jest.fn(),
}));
jest.mock('@/api/activities', () => ({
  ...jest.requireActual('@/api/activities'),
  updateActivity: jest.fn(),
  deleteActivity: jest.fn(),
  createActivity: jest.fn(),
  reorderActivities: jest.fn(),
  listActivities: jest.fn(async () => []),
}));
jest.mock('@/features/expenses/markerStorage', () => ({
  markerStorage: {
    add: jest.fn(async () => undefined),
    list: jest.fn(async () => []),
    remove: jest.fn(async () => undefined),
  },
}));
jest.mock('@/api/finance', () => ({
  ...jest.requireActual('@/api/finance'),
  createExpense: jest.fn(),
  updateExpense: jest.fn(),
  deleteExpense: jest.fn(),
  getExpenses: jest.fn(async () => []),
  getFinance: jest.fn(),
  getSettlements: jest.fn(async () => []),
}));

const dto = (id: string, title: string, extra: Partial<BookingDto> = {}): BookingDto => {
  const { creator, activityId, expenseId, ...rest } = booking(id, title);
  void creator;
  void activityId;
  void expenseId;
  return {
    ...rest,
    durationMinutes: null,
    activity: null,
    expense: null,
    expenseDeleted: false,
    canDelete: true,
    ...extra,
  };
};

const bookings = () => [dto('a', 'A', { version: 2 }), dto('b', 'B')];

let client = createQueryClient();
const key = bookingKeys.trip('u1', 't1');
const data = () => client.getQueryData<BookingDto[]>(key);
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

beforeEach(() => {
  jest.clearAllMocks();
  client = createQueryClient();
  client.setQueryData(key, bookings());
});
afterEach(() => clearQueryClient(client));

describe('keys', () => {
  it('belong to one account and one trip, and hold ids only', () => {
    expect(bookingKeys.trip('u1', 't1')).toEqual(['bookings', 'u1', 'trip', 't1']);
    expect(bookingKeys.trip('u2', 't1')).not.toEqual(bookingKeys.trip('u1', 't1'));
    expect(bookingKeys.expenseOptions('u1', 't1')).toEqual(['booking-expenses', 'u1', 't1']);
    expect(bookingWriteKeys.target('u1', 't1', targets.booking('b'))).toEqual([
      'booking-write',
      'u1',
      't1',
      'booking:b',
    ]);
  });

  it('are separate from the finance: marking bookings stale leaves it alone', () => {
    const financeKey = ['finance', 'u1', 'trip', 't1'];
    client.setQueryData(financeKey, { balances: [] });
    markBookingsStale(client, 'u1', 't1');
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(financeKey)?.isInvalidated).toBe(false);
    expect(bookingKeys.trip('u1', 't1')[0]).toBe('bookings');
  });
});

describe('answers applied to the cache', () => {
  it('an answer older than what is cached changes nothing', () => {
    putBooking(client, 'u1', 't1', dto('a', 'Old', { version: 1 }));
    expect(data()![0].title).toBe('A');
    putBooking(client, 'u1', 't1', dto('a', 'New', { version: 3 }));
    expect(data()![0].title).toBe('New');
  });

  it('adds a new booking last and removes one', () => {
    putBooking(client, 'u1', 't1', dto('c', 'C'));
    expect(data()!.map((b) => b.id)).toEqual(['a', 'b', 'c']);
    removeBooking(client, 'u1', 't1', 'a');
    expect(data()!.map((b) => b.id)).toEqual(['b', 'c']);
  });

  it('creates no entry for an account that has none', () => {
    putBooking(client, 'someone-else', 't1', dto('x', 'X'));
    removeBooking(client, 'someone-else', 't1', 'x');
    expect(client.getQueryData(bookingKeys.trip('someone-else', 't1'))).toBeUndefined();
  });

  it('marking stale reads nothing now and keeps what is shown', async () => {
    const read = jest.fn(async () => bookings());
    await client.fetchQuery({ queryKey: key, queryFn: read, staleTime: 0 });
    expect(read).toHaveBeenCalledTimes(1);
    markBookingsStale(client, 'u1', 't1');
    await Promise.resolve();
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(key)?.fetchStatus).toBe('idle');
    expect(read).toHaveBeenCalledTimes(1);
    expect(data()).toHaveLength(2);
    // No entry is made for an account or trip that has none.
    markBookingsStale(client, 'u9', 't9');
    expect(client.getQueryState(bookingKeys.trip('u9', 't9'))).toBeUndefined();
  });

  it('keeps the server order when a booking is added or changes its date', () => {
    putBooking(client, 'u1', 't1', dto('c', 'C', { startDate: '2027-01-01' }));
    expect(data()![0].id).toBe('c');
    putBooking(client, 'u1', 't1', dto('d', 'D', { startDate: '2027-01-01', startTime: '08:00' }));
    expect(data()!.map((b) => b.id)).toEqual(['d', 'c', 'a', 'b']);
    putBooking(client, 'u1', 't1', dto('b', 'B', { startDate: '2026-12-31', version: 1 }));
    expect(data()![0].id).toBe('b');
  });
});

describe('forgetting a trip', () => {
  it('drops an entry nobody is reading, and the expense titles with it', () => {
    client.setQueryData(bookingKeys.expenseOptions('u1', 't1'), [{ id: 'e', title: 'E' }]);
    dropBookings(client, 'u1', 't1');
    expect(data()).toBeUndefined();
    expect(client.getQueryData(bookingKeys.expenseOptions('u1', 't1'))).toBeUndefined();
  });

  it('when it leaves the list (access lost)', () => {
    dropFromList(client, 'u1', 't1');
    expect(data()).toBeUndefined();
  });

  it('when it is joined again', () => {
    afterAccepted(client, 'u1', 'invitation', 't1');
    expect(data()).toBeUndefined();
  });

  it.each([
    ['left', useLeaveTrip],
    ['deleted', useDeleteTrip],
  ])('once the page of a trip that was %s is left', async (_name, hook) => {
    const { result } = await renderHook(() => hook('t1'), { wrapper });
    await act(async () => result.current.forget());
    expect(data()).toBeUndefined();
  });

  it('leaves another trip and another account alone', () => {
    client.setQueryData(bookingKeys.trip('u1', 't2'), bookings());
    client.setQueryData(bookingKeys.trip('u2', 't1'), bookings());
    dropFromList(client, 'u1', 't1');
    expect(client.getQueryData(bookingKeys.trip('u1', 't2'))).toBeDefined();
    expect(client.getQueryData(bookingKeys.trip('u2', 't1'))).toBeDefined();
  });
});

describe('after a change of members', () => {
  const invalidated = () => client.getQueryState(key)?.isInvalidated;

  it('reads again once a member is removed: who may delete changed', async () => {
    const { result } = await renderHook(() => useRemoveMember('t1'), { wrapper });
    await act(async () => {
      await result.current.remove('u2');
    });
    expect(removeMember).toHaveBeenCalled();
    expect(invalidated()).toBe(true);
  });

  it('reads again once ownership moves: who may delete changed', async () => {
    const { result } = await renderHook(() => useTransferOwnership('t1'), { wrapper });
    await act(async () => {
      await result.current.transfer('u2');
    });
    expect(transferOwnership).toHaveBeenCalled();
    expect(invalidated()).toBe(true);
  });

  it('a refused removal or transfer reads them again too', async () => {
    (removeMember as jest.Mock).mockRejectedValueOnce(new ApiError('http', 400, 'x'));
    (transferOwnership as jest.Mock).mockRejectedValueOnce(new ApiError('http', 400, 'x'));
    const removal = await renderHook(() => useRemoveMember('t1'), { wrapper });
    const transfer = await renderHook(() => useTransferOwnership('t1'), { wrapper });
    await act(async () => {
      await removal.result.current.remove('u2');
      await transfer.result.current.transfer('u2');
    });
    expect(invalidated()).toBe(true);
  });

  /** A read that started before the change would bring the old state back: it is cancelled. */
  async function readOnItsWay(change: () => Promise<unknown>) {
    let answer!: (items: BookingDto[]) => void;
    const reading = client
      .fetchQuery({
        queryKey: key,
        queryFn: () => new Promise<BookingDto[]>((resolve) => (answer = resolve)),
        staleTime: 0,
      })
      .catch(() => undefined);
    await act(change);
    answer([dto('old', 'Old')]);
    await reading;
    expect(data()?.map((b) => b.id)).not.toContain('old');
  }

  it('a removal cancels a read on its way, which may predate it', async () => {
    const { result } = await renderHook(() => useRemoveMember('t1'), { wrapper });
    await readOnItsWay(() => result.current.remove('u2'));
  });

  it('a transfer cancels a read on its way, which may predate it', async () => {
    const { result } = await renderHook(() => useTransferOwnership('t1'), { wrapper });
    await readOnItsWay(() => result.current.transfer('u2'));
  });
});

describe('after a linked record changes', () => {
  const stale = (k: readonly unknown[] = key) => client.getQueryState(k)?.isInvalidated;
  const optionsKey = bookingKeys.expenseOptions('u1', 't1');
  const activity = (title: string) =>
    ({ id: 'act-1', tripId: 't1', title, version: 1, position: 0, date: null }) as never;

  beforeEach(() => {
    client.setQueryData(optionsKey, [{ id: 'exp-1', title: 'E' }]);
    // Other trip and other account: they must stay clean in every case below.
    client.setQueryData(bookingKeys.trip('u1', 't2'), bookings());
    client.setQueryData(bookingKeys.trip('u2', 't1'), bookings());
    client.setQueryData(bookingKeys.expenseOptions('u1', 't2'), []);
  });

  const othersClean = () => {
    expect(stale(bookingKeys.trip('u1', 't2'))).toBe(false);
    expect(stale(bookingKeys.trip('u2', 't1'))).toBe(false);
    expect(stale(bookingKeys.expenseOptions('u1', 't2'))).toBe(false);
  };

  it('an activity edit that succeeds marks this trip stale, and reads nothing now', async () => {
    const { result } = await renderHook(() => useActivityWrites('t1'), { wrapper });
    (updateActivity as jest.Mock).mockResolvedValue(activity('New'));
    expect(stale()).toBe(false);
    await act(async () => {
      await result.current.update('act-1', 0, { title: 'New' });
    });
    expect(updateActivity).toHaveBeenCalled();
    expect(stale()).toBe(true);
    expect(stale(optionsKey)).toBe(true);
    expect(data()).toHaveLength(2);
    othersClean();
  });

  it('an activity edit that is refused marks it stale too', async () => {
    const { result } = await renderHook(() => useActivityWrites('t1'), { wrapper });
    (updateActivity as jest.Mock).mockRejectedValue(new ApiError('http', 422, 'x'));
    await act(async () => {
      await result.current.update('act-1', 0, { title: 'New' });
    });
    expect(stale()).toBe(true);
    othersClean();
  });

  it('an activity deletion marks this trip stale', async () => {
    const { result } = await renderHook(() => useActivityWrites('t1'), { wrapper });
    (deleteActivity as jest.Mock).mockResolvedValue(undefined);
    await act(async () => {
      await result.current.remove('act-1');
    });
    expect(deleteActivity).toHaveBeenCalled();
    expect(stale()).toBe(true);
    othersClean();
  });

  it('creating an activity changes no booking, so nothing is marked', async () => {
    const { result } = await renderHook(() => useActivityWrites('t1'), { wrapper });
    (createActivity as jest.Mock).mockResolvedValue(activity('Fresh'));
    await act(async () => {
      await result.current.create({ title: 'Fresh' } as never);
    });
    expect(createActivity).toHaveBeenCalled();
    expect(stale()).toBe(false);
    expect(stale(optionsKey)).toBe(false);
    othersClean();
  });

  it('ordering activities does not either', async () => {
    const { result } = await renderHook(() => useActivityWrites('t1'), { wrapper });
    await act(async () => {
      await result.current.reorder(null, ['x']).catch(() => undefined);
    });
    expect(stale()).toBe(false);
  });

  it('an expense edit that succeeds marks this trip stale', async () => {
    const { result } = await renderHook(() => useFinanceWrites('t1'), { wrapper });
    (updateExpense as jest.Mock).mockResolvedValue({ id: 'exp-1', version: 1 });
    await act(async () => {
      await result.current.update('exp-1', { version: 0 } as never);
    });
    expect(updateExpense).toHaveBeenCalled();
    expect(stale()).toBe(true);
    expect(stale(optionsKey)).toBe(true);
    othersClean();
  });

  it('an expense edit that is refused, and a deletion, mark it as well', async () => {
    const { result } = await renderHook(() => useFinanceWrites('t1'), { wrapper });
    (updateExpense as jest.Mock).mockRejectedValue(new ApiError('http', 422, 'x'));
    await act(async () => {
      await result.current.update('exp-1', { version: 0 } as never);
    });
    expect(stale()).toBe(true);
    await act(async () => {
      await client.fetchQuery({ queryKey: key, queryFn: () => bookings(), staleTime: 0 });
    });
    expect(stale()).toBe(false);
    (deleteExpense as jest.Mock).mockResolvedValue(undefined);
    await act(async () => {
      await result.current.remove('exp-1');
    });
    expect(stale()).toBe(true);
    othersClean();
  });

  it('creating an expense marks the expense titles of the picker stale, for this trip only', async () => {
    const { result } = await renderHook(() => useFinanceWrites('t1'), { wrapper });
    (createExpense as jest.Mock).mockResolvedValue({ id: 'exp-9', version: 0 });
    expect(stale(optionsKey)).toBe(false);
    await act(async () => {
      await result.current.create({ clientKey: 'k1', description: 'New' } as never);
    });
    expect(createExpense).toHaveBeenCalled();
    expect(stale(optionsKey)).toBe(true);
    othersClean();
  });

  it('only the bookings are touched: nothing is added to the finance cache', async () => {
    const { result } = await renderHook(() => useActivityWrites('t1'), { wrapper });
    (deleteActivity as jest.Mock).mockResolvedValue(undefined);
    await act(async () => {
      await result.current.remove('act-1');
    });
    expect(client.getQueryCache().findAll({ queryKey: ['finance'] })).toHaveLength(0);
  });
});
