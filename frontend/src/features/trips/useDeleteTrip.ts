import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import { ApiError } from '@/api/client';
import { isTripUnavailable, isUncertainOutcome } from '@/api/describeError';
import { deleteTrip, getTrip } from '@/api/trips';
import { dropBookings } from '@/features/bookings/bookingCache';
import { dropChecklists } from '@/features/checklists/checklistCache';
import { dropFinance } from '@/features/expenses/financeCache';
import { useAuth } from '@/features/auth/AuthProvider';
import { itineraryKeys } from '@/features/itinerary/itineraryCache';
import { memberKeys } from '@/features/members/memberKeys';

import { dropFromList, putTrip } from './tripCache';
import { tripKeys } from './useTrips';

/**
 * What a delete (or the check after an unclear one) came to. The screen turns it into navigation
 * and wording; nothing here claims more than the server said:
 *
 * - `deleted`: the server answered 204. The only outcome that proves the trip was deleted.
 * - `unavailable`: HTTP 404 (on the DELETE or on the check). The trip is not accessible to this
 *   account. That is not proof that this request deleted it: the trip may have been deleted
 *   elsewhere, by an earlier attempt whose answer was lost, or never been this account's.
 * - `accessible`: the check read the trip, so it is accessible right now. It does NOT say the
 *   delete failed: the server may still be processing it.
 * - `unknown`: no answer to the DELETE and none to the check; nothing is known.
 * - `failed`: the server refused outright (validation, authorisation, session), or there is no
 *   signed-in user to act for: nothing was sent or deleted.
 * - `ignored`: a second press while one runs, or the account changed: nothing to report.
 */
export type DeleteOutcome =
  | { kind: 'deleted' }
  | { kind: 'unavailable' }
  | { kind: 'accessible' }
  | { kind: 'unknown' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ignored' };

/**
 * Where a delete stands, kept in the query cache under the signed-in user's key (so it survives
 * leaving the page and coming back, and disappears with everything else on sign-out or an account
 * change). Nothing is stored for a delete that has a definite result.
 *
 * - `deleting` / `verifying`: a request is running.
 * - `unknown`: the DELETE had no usable answer and neither did the check. Only the GET may be
 *   repeated until the server answers; no second DELETE is offered.
 * - `accessible`: the check found the trip. The user may check again or go on using the trip.
 */
export type DeleteStatus = 'deleting' | 'verifying' | 'unknown' | 'accessible';
/** What the entry holds: `idle` is "nothing pending". (An observer is told about new data, not about a removed entry.) */
type Stored = DeleteStatus | 'idle';

const isRunning = (status: Stored | null | undefined) =>
  status === 'deleting' || status === 'verifying';

/** Cache bookkeeping that must never change what the server answered: a failure here is not an outcome. */
function bestEffort(action: () => unknown) {
  try {
    const result = action();
    // A rejected promise is just as unwanted as a throw.
    if (result instanceof Promise) result.catch(() => {});
  } catch {
    // Nothing to do: the caches catch up the next time the trip or the list is read.
  }
}

/**
 * Deletes a trip, exactly once. The DELETE is sent at most one time per press and never retried by
 * anything (mutations are not used here on purpose: TanStack would not add anything but retries
 * and a second state machine). When it ends without a usable answer (network, timeout, 5xx,
 * unreadable 2xx; see `isUncertainOutcome`) the hook makes exactly one GET to find out what the
 * server holds. If that fails too the status is `unknown`, and `check()` repeats only the GET.
 *
 * The state of the operation lives in the cache entry `tripKeys.deleteStatus(user, id)` and not in
 * the component: a request keeps going when the page is left or remounted, a second press is
 * refused whichever page instance it comes from, and an uncertain result is still there when the
 * user comes back. Results are only ever written to an entry that still exists, so nothing is
 * reported (or brought back) after sign-out or an account change cleared the cache.
 *
 * A ref blocks a second call in the same tick (state alone would let two presses through). The user
 * id is captured when the request starts and sent with it (`expectUserId`). Without a signed-in
 * user nothing is sent at all.
 *
 * Nothing leaves a busy state behind. Cache bookkeeping around an answer is best effort (it cannot
 * change the outcome), and an exception from anywhere else ends the operation instead of hanging it:
 * once the DELETE may have gone out the state becomes `unknown` (only the GET can follow, never a
 * second DELETE); before that, the delete just did not happen (`failed`). The "started" ref is
 * always released.
 */
export function useDeleteTrip(id: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const { data } = useQuery<Stored, Error>({
    queryKey: tripKeys.deleteStatus(userId, id),
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const status: DeleteStatus | null = data && data !== 'idle' ? data : null;
  const started = useRef(false);
  // Set right before the DELETE is handed to the network layer: from then on it may have been sent.
  const deleteMayBeSent = useRef(false);
  const mounted = useRef(true);
  const currentUser = useRef(userId);
  useEffect(() => {
    currentUser.current = userId;
  }, [userId]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const read = useCallback(
    (owner: string) => queryClient.getQueryData<Stored>(tripKeys.deleteStatus(owner, id)),
    [id, queryClient],
  );

  /** Moves an entry that exists to `next` (null: nothing pending). Never creates one. */
  const move = useCallback(
    (owner: string, next: DeleteStatus | null) => {
      const key = tripKeys.deleteStatus(owner, id);
      if (queryClient.getQueryData(key) === undefined) return;
      queryClient.setQueryData<Stored>(key, next ?? 'idle');
    },
    [id, queryClient],
  );

  const afterGone = useCallback(
    (owner: string) => {
      bestEffort(() => queryClient.cancelQueries({ queryKey: tripKeys.detail(owner, id) }));
      bestEffort(() => dropFromList(queryClient, owner, id));
      bestEffort(() => queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) }));
    },
    [id, queryClient],
  );

  /** The one GET. */
  const verify = useCallback(
    async (owner: string): Promise<DeleteOutcome> => {
      move(owner, 'verifying');
      try {
        const trip = await getTrip(id, undefined, owner);
        bestEffort(() => putTrip(queryClient, owner, trip));
        return { kind: 'accessible' };
      } catch (error) {
        if (isTripUnavailable(error)) {
          afterGone(owner);
          return { kind: 'unavailable' };
        }
        // The server may or may not have deleted it: what is cached can no longer be trusted.
        bestEffort(() =>
          queryClient.invalidateQueries({ queryKey: tripKeys.all(owner), refetchType: 'none' }),
        );
        return { kind: 'unknown' };
      }
    },
    [afterGone, id, move, queryClient],
  );

  const run = useCallback(
    async (
      first: 'deleting' | 'verifying',
      step: (owner: string) => Promise<DeleteOutcome>,
    ): Promise<DeleteOutcome> => {
      // No identity, no request: there is nobody to act for, and `expectUserId` must never be
      // skipped. (The screens only offer this to the trip's owner, but the hook does not rely on it.)
      if (userId === null) {
        return {
          kind: 'failed',
          error: new ApiError('session_expired', 0, 'No signed-in user to act for.'),
        };
      }
      const owner = userId;
      const current = read(owner);
      if (started.current || isRunning(current)) return { kind: 'ignored' };
      // An uncertain delete (the DELETE may have gone out) only ever gets the GET until the user
      // has dismissed it: a second DELETE is not an option, whatever the screen shows.
      if (first === 'deleting' && (current === 'unknown' || current === 'accessible')) {
        return { kind: 'ignored' };
      }
      started.current = true;
      deleteMayBeSent.current = false;
      /** Something unexpected broke: what is known decides what is left (see the hook's comment). */
      const unexpected = (error: unknown): DeleteOutcome =>
        deleteMayBeSent.current || first === 'verifying'
          ? { kind: 'unknown' }
          : { kind: 'failed', error };
      const settled = (outcome: DeleteOutcome) =>
        outcome.kind === 'accessible' || outcome.kind === 'unknown' ? outcome.kind : null;
      try {
        queryClient.setQueryData<Stored>(tripKeys.deleteStatus(owner, id), first);
        let outcome: DeleteOutcome;
        try {
          outcome = await step(owner);
        } catch (error) {
          outcome = unexpected(error);
        }
        // Another account signed in, or the cache was cleared (sign-out): nobody wants this result.
        if (mounted.current && currentUser.current !== owner) return { kind: 'ignored' };
        if (read(owner) === undefined) return { kind: 'ignored' };
        move(owner, settled(outcome));
        return outcome;
      } catch (error) {
        // The bookkeeping itself broke (the entry could not be written or read).
        const outcome = unexpected(error);
        bestEffort(() => move(owner, settled(outcome)));
        return outcome;
      } finally {
        started.current = false;
      }
    },
    [id, move, queryClient, read, userId],
  );

  const remove = useCallback(
    () =>
      run('deleting', async (owner) => {
        try {
          deleteMayBeSent.current = true;
          await deleteTrip(id, undefined, owner);
        } catch (error) {
          if (error instanceof ApiError && error.kind === 'http' && error.status === 404) {
            afterGone(owner);
            return { kind: 'unavailable' };
          }
          // Anything that is not a definitive answer of the server (including an unexpected
          // exception from the request layer) may have come after the DELETE went out: look.
          if (isUncertainOutcome(error) || !(error instanceof ApiError)) return verify(owner);
          if (error.kind === 'http' && error.status === 403) {
            // Not the owner any more: read the role again so the owner controls go.
            bestEffort(() =>
              queryClient.invalidateQueries({ queryKey: tripKeys.detail(owner, id) }),
            );
            bestEffort(() => queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) }));
            // The role badges too. `exact`: the key is also the prefix of the owner-only lists.
            bestEffort(() =>
              queryClient.invalidateQueries({
                queryKey: memberKeys.list(owner, id),
                exact: true,
              }),
            );
          }
          return { kind: 'failed', error };
        }
        afterGone(owner);
        return { kind: 'deleted' };
      }),
    [afterGone, id, queryClient, run, verify],
  );

  /** Only the GET, never a DELETE. */
  const check = useCallback(() => run('verifying', (owner) => verify(owner)), [run, verify]);

  /** "Keep using this trip": drops an uncertain delete from the state. Sends nothing. */
  const dismiss = useCallback(() => {
    if (userId === null) return;
    const current = read(userId);
    if (current === 'unknown' || current === 'accessible') move(userId, null);
  }, [move, read, userId]);

  /** Removes the trip's detail entry. Call after leaving the screen, so nothing refetches it. */
  const forget = useCallback(() => {
    queryClient.removeQueries({ queryKey: tripKeys.detail(userId, id) });
    queryClient.removeQueries({ queryKey: itineraryKeys.trip(userId, id) });
    dropFinance(queryClient, userId, id);
    dropChecklists(queryClient, userId, id);
    dropBookings(queryClient, userId, id);
  }, [id, queryClient, userId]);

  return { status, busy: isRunning(status), remove, check, dismiss, forget };
}
