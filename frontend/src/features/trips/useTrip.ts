import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { isTripUnavailable } from '@/api/describeError';
import { getTrip, type TripDto } from '@/api/trips';
import { useAuth } from '@/features/auth/AuthProvider';

import { dropFromList } from './tripCache';
import { tripKeys } from './useTrips';

export type TripResult = {
  /** The trip, possibly out of date (see `refreshFailed`). Undefined while loading or unavailable. */
  trip: TripDto | undefined;
  isLoading: boolean;
  /** The server says this trip is not there for this account (404, or an id that is not a UUID). */
  unavailable: boolean;
  /** Only when there is nothing to show: a failed refresh keeps the trip (see `refreshFailed`). */
  error: Error | null;
  isRefreshing: boolean;
  /** The last refresh failed and the trip shown is the one saved earlier. */
  refreshFailed: boolean;
  /**
   * A successful read of the trip from the server (GET /trips/{id}, or the answer to a reload)
   * completed after this hook mounted. A copy taken from the list, or left in the cache by an
   * earlier visit, is never "verified".
   *
   * This is not a guarantee that the GET was sent after mount: a GET already in flight when the
   * screen opened (started by another observer of the same entry) is reused, not repeated, and its
   * answer counts. And it is a point in time: whatever changes on the server afterwards is not seen
   * until the next read, so a write that follows is still last-write-wins.
   */
  verified: boolean;
  refetch: () => void;
};

type UseTripOptions = {
  /** `false` stops every request (e.g. while the screen is not the one being looked at). */
  enabled?: boolean;
  /**
   * Read the trip from the server when the screen opens, whatever the age of what is cached
   * (`refetchOnMount: 'always'`; an identical request already in flight is joined, not repeated),
   * and report `verified` once a read has succeeded. The cached trip is still returned straight
   * away, so a form can render at once and wait to be allowed to save.
   */
  verify?: boolean;
};

/**
 * The trip from the list cache of this user, when that list is trustworthy: it has the trip and
 * has not been marked invalid (an uncertain write). Never reads another user's entries: the key
 * starts with the signed-in user's id.
 */
function fromList(client: QueryClient, userId: string | null, id: string): TripDto | undefined {
  const key = tripKeys.list(userId);
  if (client.getQueryState(key)?.isInvalidated) return undefined;
  return client.getQueryData<TripDto[]>(key)?.find((t) => t.id === id);
}

/**
 * One trip of the signed-in user, from GET /trips/{id}.
 *
 * It starts with the trip from the cached list when there is one (`initialData`, timestamped with
 * the list's own age, so it still counts as stale and is fetched again when the list was old). It
 * is real cached data and not a placeholder: when the refresh fails the trip stays on screen and
 * `refreshFailed` says so. An unavailable answer (404 or 400) replaces the content even if a trip
 * was cached: that is the newer fact.
 *
 * An unavailable answer also takes the trip out of the cached list (and marks the list stale), so
 * My Trips does not keep offering a trip the server just said is not there for this account.
 *
 * `enabled: false` stops every request (see `UseTripOptions`).
 */
export function useTrip(
  id: string,
  { enabled = true, verify = false }: UseTripOptions = {},
): TripResult {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  // How many answers the cache entry had taken when this screen opened: more than that means a read
  // (or reload) completed after it opened, whatever the clock says.
  const [answersAtOpen] = useState(
    () => queryClient.getQueryState(tripKeys.detail(userId, id))?.dataUpdateCount ?? 0,
  );

  const query = useQuery({
    queryKey: tripKeys.detail(userId, id),
    queryFn: async ({ signal }) => {
      try {
        return await getTrip(id, signal, userId ?? undefined);
      } catch (error) {
        if (isTripUnavailable(error)) {
          dropFromList(queryClient, userId, id);
          void queryClient.invalidateQueries({ queryKey: tripKeys.list(userId) });
        }
        throw error;
      }
    },
    enabled: enabled && userId !== null,
    refetchOnMount: verify ? 'always' : true,
    initialData: () => fromList(queryClient, userId, id),
    initialDataUpdatedAt: () => queryClient.getQueryState(tripKeys.list(userId))?.dataUpdatedAt,
  });
  const { data, dataUpdatedAt, error, isPending, isFetching, isError, refetch } = query;
  // Reading `dataUpdatedAt` also makes every answer, even an identical one, re-render this hook.
  const answers = dataUpdatedAt
    ? (queryClient.getQueryState(tripKeys.detail(userId, id))?.dataUpdateCount ?? 0)
    : 0;
  const unavailable = isError && isTripUnavailable(error);

  return useMemo<TripResult>(
    () => ({
      trip: unavailable ? undefined : data,
      isLoading: isPending && !unavailable,
      unavailable,
      error: data || unavailable ? null : error,
      isRefreshing: Boolean(data) && isFetching && !unavailable,
      refreshFailed: Boolean(data) && isError && !isFetching && !unavailable,
      verified: Boolean(data) && !unavailable && answers > answersAtOpen,
      refetch: () => void refetch(),
    }),
    [data, answers, error, isPending, isFetching, isError, unavailable, refetch, answersAtOpen],
  );
}
