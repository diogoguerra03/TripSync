import { useQueryClient } from '@tanstack/react-query';

import { removeCover, selectCover } from '@/api/covers';
import { isTripUnavailable, isUncertainOutcome } from '@/api/describeError';
import { ApiError } from '@/api/client';
import { getTrip, type TripDto } from '@/api/trips';
import { useAuth } from '@/features/auth/AuthProvider';
import { memberKeys } from '@/features/members/memberKeys';
import { holdUpdates } from '@/features/realtime/localWrites';
import { dropFromList, putTrip } from '@/features/trips/tripCache';
import { tripKeys } from '@/features/trips/useTrips';

import { isForbidden, isTripLost } from './messages';

/** What was asked for: this photograph as the cover, or (null) no cover. */
export type CoverIntent = string | null;

export type CoverOutcome =
  /** The server has what was asked for. */
  | { kind: 'done' }
  /** Refused or not carried out, for sure. */
  | { kind: 'failed'; error: unknown }
  /** Read again after an unclear answer: the server does not have it. */
  | { kind: 'notDone' }
  /** A photograph was asked for, and the saved cover cannot be read: it may or may not be that one. */
  | { kind: 'unreadable' }
  /** Nothing is known: only a read can tell. */
  | { kind: 'unconfirmed' }
  | { kind: 'lost' }
  | { kind: 'forbidden' };

/** An unreadable cover is a cover all the same: it never counts as removed. */
const has = (trip: TripDto, intent: CoverIntent) =>
  intent === null ? !trip.cover && !trip.coverUnreadable : trip.cover?.photoId === intent;

/**
 * Choosing and removing a cover. Success is only reported when the trip the server returns has
 * exactly what was asked for. An unclear answer (no answer, a server failure) is settled by reading
 * the trip, never by sending again. Every cache change is made for the user the request was for,
 * so an answer that arrives after an account change creates nothing for anyone else.
 */
export function useCoverWrites(tripId: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;

  /** My Trips and the Overview read the same two entries. */
  async function apply(owner: string, trip: TripDto) {
    // A read still on its way may predate the change: it must not land on top of it.
    await queryClient.cancelQueries({ queryKey: tripKeys.detail(owner, tripId) });
    await queryClient.cancelQueries({ queryKey: tripKeys.list(owner) });
    putTrip(queryClient, owner, trip);
    void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
  }

  function lost(owner: string): CoverOutcome {
    dropFromList(queryClient, owner, tripId);
    void queryClient.invalidateQueries({ queryKey: tripKeys.detail(owner, tripId) });
    void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
    return { kind: 'lost' };
  }

  function forbidden(owner: string): CoverOutcome {
    void queryClient.invalidateQueries({ queryKey: tripKeys.detail(owner, tripId) });
    void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
    void queryClient.invalidateQueries({ queryKey: memberKeys.list(owner, tripId), exact: true });
    return { kind: 'forbidden' };
  }

  /** One read of the trip as it is now. */
  async function checkNow(intent: CoverIntent): Promise<CoverOutcome> {
    const owner = userId;
    if (owner === null) return { kind: 'unconfirmed' };
    try {
      const trip = await getTrip(tripId, undefined, owner);
      await apply(owner, trip);
      if (has(trip, intent)) return { kind: 'done' };
      return { kind: intent !== null && trip.coverUnreadable ? 'unreadable' : 'notDone' };
    } catch (error) {
      return isTripUnavailable(error) ? lost(owner) : { kind: 'unconfirmed' };
    }
  }

  async function sendNow(intent: CoverIntent): Promise<CoverOutcome> {
    const owner = userId;
    if (owner === null) {
      return {
        kind: 'failed',
        error: new ApiError('session_expired', 0, 'No signed-in user to act for.'),
      };
    }
    try {
      const trip =
        intent === null
          ? await removeCover(tripId, owner)
          : await selectCover(tripId, intent, owner);
      if (has(trip, intent)) {
        await apply(owner, trip);
        return { kind: 'done' };
      }
    } catch (error) {
      if (isTripLost(error)) return lost(owner);
      if (isForbidden(error)) return forbidden(owner);
      // The cover refusals (503 among them) are made before anything is saved.
      const refused = error instanceof ApiError && error.code?.startsWith('cover_');
      if (refused || !isUncertainOutcome(error)) return { kind: 'failed', error };
    }
    // It may have been carried out: nothing cached is trusted until read again.
    const queryKey = tripKeys.all(owner);
    await queryClient.cancelQueries({ queryKey });
    await queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
    return checkNow(intent);
  }

  /** Remote changes of the trip wait until the write, and its read, are settled. */
  async function held(work: () => Promise<CoverOutcome>): Promise<CoverOutcome> {
    const release = holdUpdates(queryClient, userId, tripId, ['trip']);
    try {
      return await work();
    } finally {
      release();
    }
  }
  const send = (intent: CoverIntent) => held(() => sendNow(intent));
  const check = (intent: CoverIntent) => held(() => checkNow(intent));

  /** For another request that learnt the trip, or the ownership, is gone. */
  function noteLost() {
    if (userId !== null) lost(userId);
  }
  function noteForbidden() {
    if (userId !== null) forbidden(userId);
  }

  return { send, check, noteLost, noteForbidden };
}
