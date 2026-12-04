import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { isTripUnavailable, isUncertainOutcome } from '@/api/describeError';
import { getTrip, updateTrip, type TripDto, type UpdateTripInput } from '@/api/trips';
import { ApiError } from '@/api/client';
import { useAuth } from '@/features/auth/AuthProvider';
import { memberKeys } from '@/features/members/memberKeys';
import { holdUpdates } from '@/features/realtime/localWrites';
import { tripWriteKey } from '@/features/realtime/writeKeys';

import { dropFromList, putTrip } from './tripCache';
import { tripKeys } from './useTrips';

type Variables = { id: string; input: UpdateTripInput; userId: string };

/** Nobody is signed in to act for: refused before anything is sent (never an unbound request). */
const noUser = () => new ApiError('session_expired', 0, 'No signed-in user to act for.');

/**
 * Saves changes to a trip (PATCH). Never retried by the mutation (0 retries by default); the PATCH
 * itself is idempotent, so the form may offer "Save" again after an uncertain outcome, but only the
 * user can ask for that.
 *
 * - Success: the answer replaces the trip in its detail entry and in the list (only entries that
 *   exist, see `tripCache`), and the list is invalidated, because a new start date can move the
 *   trip to another place in it.
 * - Uncertain outcome (see `isUncertainOutcome`): everything cached for this user is marked
 *   invalid without refetching (a request that was running is cancelled first, its answer could
 *   predate the change); the screens refetch when they next need it.
 * - 404: the trip is not available to this account any more. It leaves the list, and its detail
 *   entry is invalidated, so the details screen finds out by itself.
 * - 403: this account is not the owner any more. The trip (which carries the role), the list and
 *   the members are read again, so owner controls do not stay on screen.
 *
 * The user id travels in the variables, not read from the closure when the request ends: a
 * running mutation gets the callbacks of the latest render, which may belong to another account.
 * The request is refused outright if the stored session is already someone else's, and when there
 * is no signed-in user at all (`session_expired`, nothing sent): the hook does not rely on the
 * screen having checked.
 */
export function useUpdateTrip(id: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;

  const mutation = useMutation<TripDto, Error, Variables>({
    mutationKey: tripWriteKey(userId, id),
    mutationFn: ({ id: tripId, input, userId: owner }) =>
      updateTrip(tripId, input, undefined, owner),
    onSuccess: (updated, { userId: owner }) => {
      putTrip(queryClient, owner, updated);
      void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
    },
    onError: async (error, { id: tripId, userId: owner }) => {
      if (error instanceof ApiError && error.kind === 'http' && error.status === 404) {
        dropFromList(queryClient, owner, tripId);
        void queryClient.invalidateQueries({ queryKey: tripKeys.detail(owner, tripId) });
        void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
        return;
      }
      if (error instanceof ApiError && error.kind === 'http' && error.status === 403) {
        void queryClient.invalidateQueries({ queryKey: tripKeys.detail(owner, tripId) });
        void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
        // The role badges too. `exact`: the key is also the prefix of the owner-only lists.
        void queryClient.invalidateQueries({
          queryKey: memberKeys.list(owner, tripId),
          exact: true,
        });
        return;
      }
      if (!isUncertainOutcome(error)) return;
      const queryKey = tripKeys.all(owner);
      await queryClient.cancelQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
    },
  });

  /**
   * One GET of the trip as it is on the server now ("Reload trip" after an uncertain save).
   * Resolves with the trip; rejects with the request's error. Updates the caches on success and,
   * when the server says the trip is unavailable, drops it from them.
   */
  const reload = useCallback(async (): Promise<TripDto> => {
    const owner = userId;
    if (owner === null) throw noUser();
    try {
      const trip = await getTrip(id, undefined, owner);
      putTrip(queryClient, owner, trip);
      void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
      return trip;
    } catch (error) {
      if (isTripUnavailable(error)) {
        dropFromList(queryClient, owner, id);
        void queryClient.invalidateQueries({ queryKey: tripKeys.detail(owner, id) });
        void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
      }
      throw error;
    }
  }, [id, queryClient, userId]);

  return {
    isPending: mutation.isPending,
    mutateAsync: (input: UpdateTripInput) => {
      if (userId === null) return Promise.reject(noUser());
      // Remote changes wait until this write is settled.
      const release = holdUpdates(queryClient, userId, id, ['trip']);
      return mutation.mutateAsync({ id, input, userId }).finally(release);
    },
    reload,
  };
}
