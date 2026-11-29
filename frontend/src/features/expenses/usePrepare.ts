import { useQuery, useQueryClient } from '@tanstack/react-query';

import { ApiError } from '@/api/client';
import { isTripUnavailable } from '@/api/describeError';
import { prepareParticipants, type PreparedMemberDto } from '@/api/finance';
import { useAuth } from '@/features/auth/AuthProvider';
import { dropUnavailableTrip } from '@/features/trips/tripCache';

import { financeKeys, refreshFinance } from './financeCache';
import { hasCode } from './messages';

export type Prepared =
  /** `limit`: the trip's history is full; only people prepared before can be named. */
  { kind: 'ready'; members: PreparedMemberDto[] } | { kind: 'limit' };

/**
 * Asks the server to give every current member an identity, when a form needs one. A POST, run
 * through the query cache only so that one request serves everyone asking at once: never again by
 * itself (no retry, focus or reconnect), kept for no longer than the dialog that asked.
 */
export function usePrepare(tripId: string, enabled: boolean) {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  const query = useQuery<Prepared>({
    queryKey: financeKeys.prepare(userId, tripId),
    queryFn: async () => {
      const owner = userId as string;
      try {
        const members = await prepareParticipants(tripId, owner);
        void refreshFinance(queryClient, owner, tripId);
        return { kind: 'ready', members };
      } catch (error) {
        if (hasCode(error, 'participant_limit_reached')) return { kind: 'limit' };
        if (isTripUnavailable(error)) dropUnavailableTrip(queryClient, owner, tripId);
        throw error;
      }
    },
    // A failed one is asked again only by `retry`: not by the dialog coming back into focus.
    enabled: (state) => enabled && userId !== null && state.state.status !== 'error',
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // Offline it fails and says so, instead of being sent later on its own.
    networkMode: 'always',
  });
  return {
    prepared: query.data,
    failed: query.isError && !query.isFetching,
    unavailable: query.error instanceof ApiError && isTripUnavailable(query.error),
    retry: () => void query.refetch(),
  };
}
