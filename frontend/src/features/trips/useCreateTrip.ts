import { useMutation, useQueryClient } from '@tanstack/react-query';

import { isUncertainOutcome } from '@/api/describeError';
import { createTrip, type CreateTripInput, type TripDto } from '@/api/trips';
import { useAuth } from '@/features/auth/AuthProvider';

import { tripKeys } from './useTrips';

type Variables = { input: CreateTripInput; userId: string | null };

/**
 * Creates a trip. Never retried (the mutation default is 0 retries): after a lost response the
 * trip may exist already.
 *
 * - Success: the new trip is put into the cached list right away (so it is on screen when My Trips
 *   opens) and the list is invalidated to sync with the server.
 * - Uncertain outcome (see `isUncertainOutcome`): the cached list can no longer be trusted, so the
 *   signed-in user's trips queries are marked invalid. The refetch is left to My Trips, which
 *   refreshes when it gets focus (`useTrips`), so the list is read after the server has settled.
 *   A request that was already running is cancelled first: its answer could predate the trip.
 *
 * The user id travels with the request (in the variables) instead of being read when the request
 * ends: TanStack Query hands a running mutation the callbacks of the latest render, so a closure
 * over the hook's `userId` would point at whoever is signed in by then. This way the answer can
 * only ever touch the entries of the user who pressed the button (`setQueryData` never creates an
 * entry, and invalidating a missing one does nothing), and the request is refused outright if the
 * stored session already belongs to someone else.
 */
export function useCreateTrip() {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;

  const mutation = useMutation<TripDto, Error, Variables>({
    mutationFn: ({ input, userId: owner }) => createTrip(input, undefined, owner ?? undefined),
    onSuccess: (created, { userId: owner }) => {
      queryClient.setQueryData<TripDto[]>(tripKeys.list(owner), (old) =>
        old && !old.some((t) => t.id === created.id) ? [...old, created] : old,
      );
      void queryClient.invalidateQueries({ queryKey: tripKeys.all(owner) });
    },
    onError: async (error, { userId: owner }) => {
      if (!isUncertainOutcome(error)) return;
      const queryKey = tripKeys.all(owner);
      await queryClient.cancelQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
    },
  });

  return {
    isPending: mutation.isPending,
    mutateAsync: (input: CreateTripInput) => mutation.mutateAsync({ input, userId }),
  };
}
