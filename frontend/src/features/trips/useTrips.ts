import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo } from 'react';

import { listTrips } from '@/api/trips';
import { useAuth } from '@/features/auth/AuthProvider';
import { useIsReady } from '@/theme';

import { mapTrip } from './mapTrip';
import { partitionTrips } from './partitionTrips';
import type { TripWithStatus } from './types';

export type TripsResult = {
  /** In progress today. */
  active: TripWithStatus[];
  upcoming: TripWithStatus[];
  past: TripWithStatus[];
  isLoading: boolean;
  /** Only when there is nothing to show: a failed refresh keeps the trips (see `refreshFailed`). */
  error: Error | null;
  /** A request is running while trips (possibly out of date) are already on screen. */
  isRefreshing: boolean;
  /** The last refresh failed and the trips shown are the ones saved earlier. */
  refreshFailed: boolean;
  refetch: () => void;
};

/**
 * Query keys always start with the signed-in user's id, so entries of one account can never be
 * read by another (the cache is also cleared when the user changes; see `QueryProvider`).
 */
export const tripKeys = {
  all: (userId: string | null) => ['trips', userId] as const,
  list: (userId: string | null) => ['trips', userId, 'list'] as const,
  detail: (userId: string | null, id: string) => ['trips', userId, 'detail', id] as const,
  /** Whether leaving the trip is running (see `useLeaveTrip`). */
  leaveStatus: (userId: string | null, id: string) =>
    ['trips', userId, 'leave-status', id] as const,
  /** Where an uncertain delete stands (see `useDeleteTrip`). */
  deleteStatus: (userId: string | null, id: string) =>
    ['trips', userId, 'delete-status', id] as const,
};

/**
 * The signed-in user's trips from the API. Status (upcoming/past) is derived from the trip dates,
 * never stored.
 *
 * The clock is read only once the app is ready (after web hydration). Until then the hook reports
 * `isLoading`, so the static HTML never contains a date-dependent classification from build time.
 *
 * When the list was marked invalid (a trip creation whose outcome is unknown, see
 * `useCreateTrip`) it is fetched again every time the screen gets focus, whatever its age, and
 * until that works the trips on screen are reported as `isRefreshing` / `refreshFailed`.
 */
export function useTrips(): TripsResult {
  const isReady = useIsReady();
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: tripKeys.list(userId),
    queryFn: ({ signal }) => listTrips(signal, userId ?? undefined),
    enabled: userId !== null,
  });
  const { data, error, isPending, isFetching, isError, refetch } = query;

  useFocusEffect(
    useCallback(() => {
      if (userId === null) return;
      if (queryClient.getQueryState(tripKeys.list(userId))?.isInvalidated) void refetch();
    }, [queryClient, userId, refetch]),
  );

  const partitioned = useMemo(
    () => (isReady && data ? partitionTrips(data.map(mapTrip), new Date()) : null),
    [isReady, data],
  );

  return useMemo<TripsResult>(
    () => ({
      active: partitioned?.active ?? [],
      upcoming: partitioned?.upcoming ?? [],
      past: partitioned?.past ?? [],
      isLoading: !isReady || isPending,
      // A failed background refresh keeps showing the trips already loaded.
      error: data ? null : error,
      isRefreshing: Boolean(data) && isFetching,
      refreshFailed: Boolean(data) && isError && !isFetching,
      refetch: () => void refetch(),
    }),
    [partitioned, isReady, isPending, isFetching, isError, data, error, refetch],
  );
}
