import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';

import type { ActivityDto } from '@/api/activities';
import { isTripUnavailable } from '@/api/describeError';
import { getInsights, type InsightsDto } from '@/api/insights';
import { useAuth } from '@/features/auth/AuthProvider';
import { itineraryKeys } from '@/features/itinerary/itineraryCache';

import { insightKeys } from './planningCache';

export type InsightsResult = {
  /** Possibly out of date (see `refreshFailed`). */
  data: InsightsDto | undefined;
  /** Nothing to show and the read failed. */
  failed: boolean;
  refreshFailed: boolean;
  isFetching: boolean;
  refetch: () => void;
};

/** Everything of the activities that an insight can depend on. A version does not move with order. */
const signatureOf = (activities: readonly ActivityDto[]) =>
  activities
    .map((a) => `${a.id}:${a.version}:${a.position}`)
    .sort()
    .join('|');

/**
 * The trip's insights. Read when the itinerary is looked at (and again each time it is returned to,
 * which covers this app's own changes elsewhere), when the activities shown change, and when a live
 * update says that the trip, its bookings or its money changed. What was read stays while reading.
 */
export function useInsights(
  tripId: string,
  { enabled, activities }: { enabled: boolean; activities: readonly ActivityDto[] | undefined },
): InsightsResult {
  const userId = useAuth().user?.id ?? null;
  const client = useQueryClient();
  const query = useQuery({
    queryKey: insightKeys.trip(userId, tripId),
    queryFn: async ({ signal }) => {
      try {
        return await getInsights(tripId, signal, userId as string);
      } catch (error) {
        // Whether the trip is still there is for the itinerary's own read to say.
        if (isTripUnavailable(error)) {
          void client.invalidateQueries({
            queryKey: itineraryKeys.trip(userId, tripId),
            exact: true,
          });
        }
        throw error;
      }
    },
    enabled: enabled && userId !== null,
    staleTime: 0,
  });

  const signature = useMemo(() => (activities ? signatureOf(activities) : null), [activities]);
  const seen = useRef<{ owner: string; signature: string } | null>(null);
  const owner = `${userId}:${tripId}`;
  useEffect(() => {
    if (signature === null) return;
    const before = seen.current;
    seen.current = { owner, signature };
    if (before && before.owner === owner && before.signature !== signature) {
      void client.invalidateQueries({ queryKey: insightKeys.trip(userId, tripId), exact: true });
    }
  }, [signature, owner, client, userId, tripId]);

  const gone = query.isError && isTripUnavailable(query.error);
  const data = gone ? undefined : query.data;
  const { refetch } = query;
  return {
    data,
    // Stays through a retry: the row, and the focus on its button, do not go while it reads.
    failed: !data && query.errorUpdateCount > 0,
    refreshFailed: Boolean(data) && query.isError && !query.isFetching,
    isFetching: query.isFetching,
    refetch: () => void refetch(),
  };
}
