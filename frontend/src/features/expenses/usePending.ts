import { useQuery, useQueryClient } from '@tanstack/react-query';

import { financeKeys, type PendingCreation, type PendingKind } from './financeCache';

/** The unsettled creation of one kind, if any, as it changes. */
export function usePending<K extends PendingKind = 'expense'>(
  userId: string | null,
  tripId: string,
  kind?: K,
): PendingCreation<K> | null {
  const queryClient = useQueryClient();
  const queryKey = financeKeys.pending(userId, tripId, kind);
  return (
    useQuery<PendingCreation<K> | null>({
      queryKey,
      queryFn: () => null,
      // Only ever written by a creation; this just watches it.
      enabled: false,
      gcTime: Infinity,
      initialData: () => queryClient.getQueryData(queryKey),
    }).data ?? null
  );
}
