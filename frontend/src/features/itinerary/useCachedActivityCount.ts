import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';

import type { ActivityDto } from '@/api/activities';
import { useAuth } from '@/features/auth/AuthProvider';

import { itineraryKeys } from './itineraryCache';

/**
 * How many activities this account's itinerary of the trip had when it was last read, or null.
 * Only looks: it never asks the server and never creates, keeps or changes a cache entry (so no
 * `useQuery`, which would do the first two). Null as well when the entry is not to be trusted: the
 * last read failed, or a write marked it out of date.
 */
export function useCachedActivityCount(tripId: string): number | null {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  const subscribe = useCallback(
    (changed: () => void) => queryClient.getQueryCache().subscribe(changed),
    [queryClient],
  );
  const read = () => {
    const state = queryClient.getQueryState<ActivityDto[]>(itineraryKeys.trip(userId, tripId));
    return state?.data && state.status === 'success' && !state.isInvalidated
      ? state.data.length
      : null;
  };
  return useSyncExternalStore(subscribe, read, () => null);
}
