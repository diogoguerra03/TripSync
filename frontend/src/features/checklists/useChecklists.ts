import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { listChecklists, type ChecklistDto } from '@/api/checklists';
import { isTripUnavailable } from '@/api/describeError';
import { useAuth } from '@/features/auth/AuthProvider';
import { dropUnavailableTrip } from '@/features/trips/tripCache';

import { checklistKeys } from './checklistCache';

/** One GET of the checklists. A 404 (or a malformed id) on it means the trip is not there. */
export async function fetchChecklists(
  client: QueryClient,
  owner: string,
  tripId: string,
  signal?: AbortSignal,
): Promise<ChecklistDto[]> {
  try {
    return await listChecklists(tripId, signal, owner);
  } catch (error) {
    if (isTripUnavailable(error)) dropUnavailableTrip(client, owner, tripId);
    throw error;
  }
}

export type ChecklistsResult = {
  /** Possibly out of date (see `refreshFailed`). Undefined while loading, on error, or unavailable. */
  checklists: ChecklistDto[] | undefined;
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

/** The checklists of a trip, read again every time a screen showing them opens. */
export function useChecklists(tripId: string, { enabled = true } = {}): ChecklistsResult {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  const queryKey = checklistKeys.trip(userId, tripId);
  const [answersAtOpen] = useState(() => queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchChecklists(queryClient, userId as string, tripId, signal),
    enabled: enabled && userId !== null,
    refetchOnMount: 'always',
  });
  const { data, dataUpdatedAt, error, isPending, isFetching, isError, refetch } = query;
  // Reading `dataUpdatedAt` makes every answer, even an identical one, re-render this hook.
  const answers = dataUpdatedAt ? (queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0) : 0;
  const unavailable = isError && isTripUnavailable(error);
  const checklists = unavailable ? undefined : data;

  return {
    checklists,
    isLoading: isPending && !unavailable,
    unavailable,
    failed: isError && !data && !unavailable,
    isRefreshing: Boolean(checklists) && isFetching,
    refreshFailed: Boolean(checklists) && isError && !isFetching,
    verified: Boolean(checklists) && answers > answersAtOpen,
    refetch: () => void refetch(),
  };
}
