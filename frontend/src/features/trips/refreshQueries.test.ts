import { QueryClient, QueryObserver } from '@tanstack/react-query';

import { bookingKeys } from '@/features/bookings/bookingCache';
import { invitationKeys } from '@/features/invitations/invitationKeys';
import { memberKeys } from '@/features/members/memberKeys';

import { myTripsRefreshKeys, refetchActive, tripRefreshKeys } from './refreshQueries';
import { tripKeys } from './useTrips';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const U = 'user-1';
const T = 'trip-1';

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
}

/** Observes a query like a mounted screen does (so it is "active"). */
function observe(
  c: QueryClient,
  key: readonly unknown[],
  fn: () => Promise<unknown>,
  enabled = true,
) {
  const observer = new QueryObserver(c, { queryKey: key, queryFn: fn, enabled });
  return observer.subscribe(() => {});
}

describe('refetchActive', () => {
  it('reads the active queries again and nothing else', async () => {
    const c = client();
    const shown = jest.fn().mockResolvedValue(['shown']);
    const hidden = jest.fn().mockResolvedValue(['hidden']);
    const stop = observe(c, bookingKeys.trip(U, T), shown);
    const stopHidden = observe(c, tripKeys.detail(U, T), hidden, false);
    await new Promise((r) => setTimeout(r, 0));
    shown.mockClear();
    await refetchActive(c, [bookingKeys.trip(U, T), tripKeys.detail(U, T)]);
    expect(shown).toHaveBeenCalledTimes(1);
    expect(hidden).not.toHaveBeenCalled();
    stop();
    stopHidden();
  });

  it('keeps the cached data when the read fails, and does not reject', async () => {
    const c = client();
    const fn = jest
      .fn()
      .mockResolvedValueOnce(['saved'])
      .mockRejectedValueOnce(new Error('offline'));
    const stop = observe(c, bookingKeys.trip(U, T), fn);
    await new Promise((r) => setTimeout(r, 0));
    await expect(refetchActive(c, [bookingKeys.trip(U, T)])).resolves.toBeUndefined();
    expect(c.getQueryData(bookingKeys.trip(U, T))).toEqual(['saved']);
    expect(c.getQueryState(bookingKeys.trip(U, T))?.status).toBe('error');
    stop();
  });

  it('recovers: a later pull replaces the failed state', async () => {
    const c = client();
    const fn = jest
      .fn()
      .mockResolvedValueOnce(['old'])
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(['new']);
    const stop = observe(c, bookingKeys.trip(U, T), fn);
    await new Promise((r) => setTimeout(r, 0));
    await refetchActive(c, [bookingKeys.trip(U, T)]);
    await refetchActive(c, [bookingKeys.trip(U, T)]);
    expect(c.getQueryData(bookingKeys.trip(U, T))).toEqual(['new']);
    expect(c.getQueryState(bookingKeys.trip(U, T))?.status).toBe('success');
    stop();
  });

  it('joins a read already on its way (a live update) instead of restarting it', async () => {
    const c = client();
    let release!: (v: unknown) => void;
    const fn = jest
      .fn()
      .mockResolvedValueOnce(['first'])
      .mockImplementationOnce(() => new Promise((r) => (release = r)));
    const stop = observe(c, bookingKeys.trip(U, T), fn);
    await new Promise((r) => setTimeout(r, 0));
    // What the stream does on an event:
    void c.invalidateQueries({ queryKey: bookingKeys.trip(U, T) });
    await new Promise((r) => setTimeout(r, 0));
    expect(fn).toHaveBeenCalledTimes(2);
    const pulled = refetchActive(c, [bookingKeys.trip(U, T)]);
    release(['live']);
    await pulled;
    expect(fn).toHaveBeenCalledTimes(2);
    expect(c.getQueryData(bookingKeys.trip(U, T))).toEqual(['live']);
    stop();
  });
});

describe('what each screen refreshes', () => {
  it('always the trip, plus the section looked at', () => {
    expect(tripRefreshKeys(U, T, 'overview')).toEqual([tripKeys.detail(U, T)]);
    expect(tripRefreshKeys(U, T, 'bookings')).toEqual([
      tripKeys.detail(U, T),
      bookingKeys.trip(U, T),
    ]);
    expect(tripRefreshKeys(U, T, 'members')).toEqual([
      tripKeys.detail(U, T),
      memberKeys.list(U, T),
      memberKeys.allInvitations(U, T),
    ]);
    for (const s of ['itinerary', 'expenses', 'checklists'] as const) {
      expect(tripRefreshKeys(U, T, s)).toHaveLength(2);
    }
  });

  it('My Trips: the trips and the invitation inbox', () => {
    expect(myTripsRefreshKeys(U)).toEqual([tripKeys.list(U), invitationKeys.mine(U)]);
  });

  it('never carries another user id', () => {
    for (const key of [...tripRefreshKeys(U, T, 'members'), ...myTripsRefreshKeys(U)]) {
      expect(key[1]).toBe(U);
    }
  });
});
