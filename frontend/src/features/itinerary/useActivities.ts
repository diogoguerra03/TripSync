import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { listActivities, type ActivityDto } from '@/api/activities';
import { isTripUnavailable } from '@/api/describeError';
import { useAuth } from '@/features/auth/AuthProvider';
import { dropUnavailableTrip } from '@/features/trips/tripCache';

import { itineraryKeys } from './itineraryCache';

/** One GET of the itinerary. A 404 (or a malformed id) on it means the trip is not there. */
export async function fetchActivities(
  client: QueryClient,
  owner: string,
  tripId: string,
  signal?: AbortSignal,
): Promise<ActivityDto[]> {
  try {
    return await listActivities(tripId, signal, owner);
  } catch (error) {
    if (isTripUnavailable(error)) dropUnavailableTrip(client, owner, tripId);
    throw error;
  }
}

export type ActivitiesResult = {
  /** Possibly out of date (see `refreshFailed`). Undefined while loading, on error, or unavailable. */
  activities: ActivityDto[] | undefined;
  isLoading: boolean;
  /** The server says the trip is not there for this account. */
  unavailable: boolean;
  /** Nothing to show and the read failed. */
  failed: boolean;
  isRefreshing: boolean;
  /** The last read failed and what is shown was saved earlier. */
  refreshFailed: boolean;
  /** A read completed after this hook mounted. */
  verified: boolean;
  refetch: () => void;
};

/** The activities of a trip, read again every time a screen showing them opens. */
export function useActivities(tripId: string, { enabled = true } = {}): ActivitiesResult {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  const queryKey = itineraryKeys.trip(userId, tripId);
  const [answersAtOpen] = useState(() => queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchActivities(queryClient, userId as string, tripId, signal),
    enabled: enabled && userId !== null,
    refetchOnMount: 'always',
  });
  const { data, dataUpdatedAt, error, isPending, isFetching, isError, refetch } = query;
  // Reading `dataUpdatedAt` makes every answer, even an identical one, re-render this hook.
  const answers = dataUpdatedAt ? (queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0) : 0;
  const unavailable = isError && isTripUnavailable(error);
  const activities = unavailable ? undefined : data;

  return {
    activities,
    isLoading: isPending && !unavailable,
    unavailable,
    failed: isError && !data && !unavailable,
    isRefreshing: Boolean(activities) && isFetching,
    refreshFailed: Boolean(activities) && isError && !isFetching,
    verified: Boolean(activities) && answers > answersAtOpen,
    refetch: () => void refetch(),
  };
}
