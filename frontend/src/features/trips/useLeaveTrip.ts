import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef } from 'react';

import { ApiError } from '@/api/client';
import { leaveTrip } from '@/api/collaboration';
import { isTripUnavailable, isUncertainOutcome } from '@/api/describeError';
import { getTrip } from '@/api/trips';
import { bookingKeys, dropBookings } from '@/features/bookings/bookingCache';
import { checklistKeys, dropChecklists } from '@/features/checklists/checklistCache';
import { dropFinance, financeKeys } from '@/features/expenses/financeCache';
import { useAuth } from '@/features/auth/AuthProvider';
import { invitationKeys } from '@/features/invitations/invitationKeys';
import { itineraryKeys } from '@/features/itinerary/itineraryCache';
import { memberKeys } from '@/features/members/memberKeys';

import { dropFromList, putTrip } from './tripCache';
import { tripKeys } from './useTrips';

/**
 * - `left`: the server answered 204.
 * - `unavailable`: 404 (on the POST or on the check): the trip is not accessible to this account.
 * - `stillMember`: no usable answer, and the check could still read the trip.
 * - `unknown`: no answer to the POST and none to the check.
 * - `failed`: the server refused outright, or nobody is signed in.
 * - `ignored`: a second press while one runs, or the account changed: nothing to report.
 */
export type LeaveOutcome =
  | { kind: 'left' }
  | { kind: 'unavailable' }
  | { kind: 'stillMember' }
  | { kind: 'unknown' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ignored' };

type Stored = 'leaving' | 'idle';

/**
 * Leaves a trip: one POST per press, never retried by itself (pressing again is harmless: the
 * server answers 404 once the account is out). After an unclear answer, one GET looks.
 *
 * As in `useDeleteTrip`, the running state is a cache entry under the signed-in user's key: it
 * survives remounting the page, and it disappears on sign-out or an account change, so a late
 * answer then changes nothing and reports nothing.
 */
export function useLeaveTrip(id: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const { data } = useQuery<Stored, Error>({
    queryKey: tripKeys.leaveStatus(userId, id),
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  /** Who has a leave running from this page (another account's does not block this one). */
  const started = useRef<string | null>(null);

  const leave = useCallback(async (): Promise<LeaveOutcome> => {
    const owner = userId;
    if (owner === null) {
      return {
        kind: 'failed',
        error: new ApiError('session_expired', 0, 'No signed-in user to act for.'),
      };
    }
    const key = tripKeys.leaveStatus(owner, id);
    if (started.current === owner || queryClient.getQueryData(key) === 'leaving') {
      return { kind: 'ignored' };
    }
    started.current = owner;
    queryClient.setQueryData<Stored>(key, 'leaving');
    try {
      // Reads in flight could otherwise answer "no access" in the middle of leaving.
      await queryClient.cancelQueries({ queryKey: tripKeys.detail(owner, id) });
      await queryClient.cancelQueries({ queryKey: memberKeys.list(owner, id) });
      await queryClient.cancelQueries({ queryKey: itineraryKeys.trip(owner, id) });
      await queryClient.cancelQueries({ queryKey: financeKeys.trip(owner, id) });
      await queryClient.cancelQueries({ queryKey: checklistKeys.trip(owner, id) });
      await queryClient.cancelQueries({ queryKey: bookingKeys.trip(owner, id) });
      let outcome: LeaveOutcome;
      try {
        await leaveTrip(id, undefined, owner);
        outcome = { kind: 'left' };
      } catch (error) {
        if (error instanceof ApiError && error.kind === 'http' && error.status === 404) {
          outcome = { kind: 'unavailable' };
        } else if (isUncertainOutcome(error) || !(error instanceof ApiError)) {
          try {
            const trip = await getTrip(id, undefined, owner);
            if (queryClient.getQueryData(key) !== undefined) putTrip(queryClient, owner, trip);
            outcome = { kind: 'stillMember' };
          } catch (checkError) {
            outcome = isTripUnavailable(checkError) ? { kind: 'unavailable' } : { kind: 'unknown' };
          }
        } else {
          outcome = { kind: 'failed', error };
        }
      }
      // Signed out or another account: the cache was cleared and nobody wants this answer.
      if (queryClient.getQueryData(key) === undefined) return { kind: 'ignored' };
      if (outcome.kind === 'left' || outcome.kind === 'unavailable') {
        await queryClient.cancelQueries({ queryKey: tripKeys.list(owner) });
        dropFromList(queryClient, owner, id);
        void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
        // The server revoked what it could of this account's invitations.
        void queryClient.invalidateQueries({ queryKey: invitationKeys.mine(owner) });
      } else {
        // Refused or unclear: what is cached about the trip and the role is read again.
        void queryClient.invalidateQueries({ queryKey: tripKeys.detail(owner, id) });
        void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
      }
      return outcome;
    } finally {
      queryClient.setQueryData<Stored>(key, (old) => (old === undefined ? undefined : 'idle'));
      if (started.current === owner) started.current = null;
    }
  }, [id, queryClient, userId]);

  /** Removes everything cached about the trip. Call after leaving the screen, so nothing refetches. */
  const forget = useCallback(() => {
    queryClient.removeQueries({ queryKey: tripKeys.detail(userId, id) });
    queryClient.removeQueries({ queryKey: memberKeys.list(userId, id) });
    queryClient.removeQueries({ queryKey: itineraryKeys.trip(userId, id) });
    dropFinance(queryClient, userId, id);
    dropChecklists(queryClient, userId, id);
    dropBookings(queryClient, userId, id);
  }, [id, queryClient, userId]);

  return { busy: data === 'leaving', leave, forget };
}
