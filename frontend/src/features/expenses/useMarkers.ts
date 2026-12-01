import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { financeKeys, type PendingKind } from './financeCache';
import { markerStorage } from './markerStorage';
import { usePending } from './usePending';

/**
 * Unresolved creations of one kind that this screen cannot send again: known only from the device's
 * marker, after a reload or from another tab. `unreadable`: the device could not be asked.
 */
export function useMarkers(userId: string | null, tripId: string, kind: PendingKind) {
  const queryClient = useQueryClient();
  const here = usePending(userId, tripId, kind)?.input.clientKey;
  const query = useQuery({
    queryKey: financeKeys.markers(userId, tripId, kind),
    queryFn: () => markerStorage.list({ userId: userId!, tripId, kind }),
    enabled: userId !== null,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
    networkMode: 'always',
  });
  useEffect(
    () =>
      markerStorage.subscribe(() => {
        void queryClient.invalidateQueries({
          queryKey: financeKeys.markers(userId, tripId, kind),
        });
      }),
    [queryClient, userId, tripId, kind],
  );
  return {
    orphans: (query.data ?? []).filter((marker) => marker.clientKey !== here),
    unreadable: query.isError,
  };
}
