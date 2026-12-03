import { useMutationState, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import {
  asBooking,
  createBooking,
  deleteBooking,
  updateBooking,
  type BookingChanges,
  type BookingDto,
  type NewBookingInput,
} from '@/api/bookings';
import { ApiError } from '@/api/client';
import { isTripUnavailable, isUncertainOutcome } from '@/api/describeError';
import { useAuth } from '@/features/auth/AuthProvider';
import { dropUnavailableTrip } from '@/features/trips/tripCache';

import { bookingKeys, bookingWriteKeys, putBooking, removeBooking, targets } from './bookingCache';
import { fetchBookings } from './useBookings';

/**
 * - `done`: the server accepted it and the cache says so.
 * - `missing`: 404 `booking_not_found`, the booking is gone.
 * - `conflict`: 409 `booking_changed`; `current` is the booking as it is now (the cache has it).
 * - `failed`: refused, nothing was written (422, 403, the limit...).
 * - `uncertain`: no usable answer, so it may or may not have happened. Nothing is sent again.
 * - `unavailable`: the trip is not there for this account.
 * - `ignored`: a second press while one runs, or the account changed: nothing to report.
 *
 * `latest`: what the one read after a problem found (undefined: not read, or the read failed).
 */
export type Outcome<T = void> =
  | { kind: 'done'; value: T }
  | { kind: 'missing'; error: unknown }
  | { kind: 'conflict'; error: unknown; current?: BookingDto }
  | { kind: 'failed'; error: unknown; latest?: BookingDto[] }
  | { kind: 'uncertain'; latest?: BookingDto[] }
  | { kind: 'unavailable' }
  | { kind: 'ignored' };

const httpError = (error: unknown, status: number): ApiError | null =>
  error instanceof ApiError && error.kind === 'http' && error.status === status ? error : null;

type Write<T> = {
  send: (owner: string) => Promise<T>;
  /** What the cache learns from the server's answer. */
  apply: (client: QueryClient, owner: string, value: T) => void;
};

/** The `current` of a 409, if it is a booking. Nothing of it is ever logged. */
function currentOf(error: ApiError): BookingDto | undefined {
  try {
    return asBooking(error.current);
  } catch {
    return undefined;
  }
}

/**
 * Every write on a trip's bookings. No optimistic updates and no automatic retries: the cache
 * changes only after the server says so. One write per target at a time, tracked in the mutation
 * cache so a rebuilt screen cannot send a second one. Every write carries the user it was started
 * for; an answer for another account is `ignored`.
 */
export function useBookingWrites(tripId: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const currentUser = useRef(userId);
  useEffect(() => {
    currentUser.current = userId;
  }, [userId]);

  const running = useMutationState({
    filters: { mutationKey: bookingWriteKeys.trip(userId, tripId), status: 'pending' },
    select: (mutation) => mutation.options.mutationKey?.[3] as string,
  });

  /**
   * The authoritative read after a write that did not end cleanly. It is a request of its own, not
   * a query fetch: a cancelled query fetch resolves with the old data, which would pass for a read.
   */
  const readAgain = useCallback(
    async (owner: string): Promise<BookingDto[] | 'gone' | undefined> => {
      const queryKey = bookingKeys.trip(owner, tripId);
      // Sign-out or an account change clears the writes: then there is nobody to read for.
      if (queryClient.isMutating({ mutationKey: bookingWriteKeys.trip(owner, tripId) }) === 0) {
        return undefined;
      }
      try {
        await queryClient.cancelQueries({ queryKey, exact: true });
        const before = queryClient.getQueryState(queryKey)?.dataUpdateCount;
        const bookings = await fetchBookings(queryClient, owner, tripId);
        if (queryClient.getQueryState(queryKey)?.dataUpdateCount === before) {
          queryClient.setQueryData<BookingDto[]>(queryKey, (old) => (old ? bookings : undefined));
        } else {
          void queryClient.invalidateQueries({ queryKey, exact: true });
        }
        return bookings;
      } catch (error) {
        if (isTripUnavailable(error)) return 'gone';
        // What is cached may predate the write: it must not go on counting as fresh.
        void queryClient.invalidateQueries({ queryKey, exact: true });
        return undefined;
      }
    },
    [queryClient, tripId],
  );

  /** After a confirmed answer: apply it, then read the list again. */
  const settle = useCallback(
    async (owner: string, apply: () => void) => {
      const queryKey = bookingKeys.trip(owner, tripId);
      await queryClient.cancelQueries({ queryKey, exact: true });
      apply();
      void queryClient.invalidateQueries({ queryKey, exact: true });
    },
    [queryClient, tripId],
  );

  const perform = useCallback(
    async <T>(owner: string, { send, apply }: Write<T>, gone: () => void): Promise<Outcome<T>> => {
      try {
        const value = await send(owner);
        await settle(owner, () => apply(queryClient, owner, value));
        return { kind: 'done', value };
      } catch (error) {
        const notFound = httpError(error, 404);
        if (notFound?.code === 'booking_not_found') {
          await settle(owner, gone);
          return { kind: 'missing', error };
        }
        // A 404 without that code is about the trip itself.
        if (notFound) {
          dropUnavailableTrip(queryClient, owner, tripId);
          return { kind: 'unavailable' };
        }
        const conflict = httpError(error, 409);
        if (conflict?.code === 'booking_changed') {
          const current = currentOf(conflict);
          if (current) await settle(owner, () => putBooking(queryClient, owner, tripId, current));
          else await readAgain(owner);
          return { kind: 'conflict', error, current };
        }
        const uncertain = isUncertainOutcome(error);
        // 403 and 409: what is on screen is not what the server has.
        const stale = httpError(error, 403) !== null || conflict !== null;
        if (!uncertain && !stale) return { kind: 'failed', error };
        const latest = await readAgain(owner);
        if (latest === 'gone') return { kind: 'unavailable' };
        return uncertain ? { kind: 'uncertain', latest } : { kind: 'failed', error, latest };
      }
    },
    [queryClient, readAgain, settle, tripId],
  );

  const run = useCallback(
    async <T>(target: string, write: Write<T>, gone: (owner: string) => void = () => {}) => {
      const owner = userId;
      if (owner === null) {
        return {
          kind: 'failed',
          error: new ApiError('session_expired', 0, 'No signed-in user to act for.'),
        } as Outcome<T>;
      }
      const ignored: Outcome<T> = { kind: 'ignored' };
      const mutationKey = bookingWriteKeys.target(owner, tripId, target);
      // The press may come from a dialog opened before the account changed.
      if (currentUser.current !== owner) return ignored;
      if (queryClient.isMutating({ mutationKey, exact: true }) > 0) return ignored;
      const mutations = queryClient.getMutationCache();
      const mutation = mutations.build<Outcome<T>, Error, void, unknown>(queryClient, {
        mutationKey,
        mutationFn: () => perform(owner, write, () => gone(owner)),
        retry: 0,
        // Never paused offline to be sent later on its own: it is sent now or it fails.
        networkMode: 'always',
      });
      const outcome = await mutation.execute(undefined);
      // Signed out or another account: the caches were cleared and nobody wants this answer.
      if (currentUser.current !== owner || !mutations.getAll().includes(mutation as never)) {
        return ignored;
      }
      return outcome;
    },
    [perform, queryClient, tripId, userId],
  );

  const actions = useMemo(
    () => ({
      create: (input: NewBookingInput) =>
        run<BookingDto>(targets.create, {
          send: (owner) => createBooking(tripId, input, owner),
          apply: (client, owner, booking) => putBooking(client, owner, tripId, booking),
        }),
      update: (bookingId: string, input: BookingChanges & { version: number }) =>
        run<BookingDto>(
          targets.booking(bookingId),
          {
            send: (owner) => updateBooking(tripId, bookingId, input, owner),
            apply: (client, owner, booking) => putBooking(client, owner, tripId, booking),
          },
          (owner) => removeBooking(queryClient, owner, tripId, bookingId),
        ),
      remove: (bookingId: string) =>
        run<void>(
          targets.booking(bookingId),
          {
            send: (owner) => deleteBooking(tripId, bookingId, owner),
            apply: (client, owner) => removeBooking(client, owner, tripId, bookingId),
          },
          (owner) => removeBooking(queryClient, owner, tripId, bookingId),
        ),
    }),
    [queryClient, run, tripId],
  );

  /** The targets (see `targets`) with a write in flight. */
  const busy = useMemo(() => new Set(running), [running]);

  return { ...actions, busy };
}
