import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { listBookings, type BookingDto } from '@/api/bookings';
import { isTripUnavailable } from '@/api/describeError';
import { getExpenses } from '@/api/finance';
import { useAuth } from '@/features/auth/AuthProvider';
import { dropUnavailableTrip } from '@/features/trips/tripCache';

import { bookingKeys } from './bookingCache';

/** One GET of the bookings. A 404 (or a malformed id) on it means the trip is not there. */
export async function fetchBookings(
  client: QueryClient,
  owner: string,
  tripId: string,
  signal?: AbortSignal,
): Promise<BookingDto[]> {
  try {
    return await listBookings(tripId, signal, owner);
  } catch (error) {
    if (isTripUnavailable(error)) dropUnavailableTrip(client, owner, tripId);
    throw error;
  }
}

export type BookingsResult = {
  /** Possibly out of date (see `refreshFailed`). Undefined while loading, on error, or unavailable. */
  bookings: BookingDto[] | undefined;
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

/**
 * The bookings of a trip. Read again whenever a screen showing them opens and the last read is more
 * than 30 seconds old (the client's stale time), or after something marked them stale.
 */
export function useBookings(tripId: string, { enabled = true } = {}): BookingsResult {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  const queryKey = bookingKeys.trip(userId, tripId);
  const [answersAtOpen] = useState(() => queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchBookings(queryClient, userId as string, tripId, signal),
    enabled: enabled && userId !== null,
  });
  const { data, dataUpdatedAt, error, isPending, isFetching, isError, refetch } = query;
  // Reading `dataUpdatedAt` makes every answer, even an identical one, re-render this hook.
  const answers = dataUpdatedAt ? (queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0) : 0;
  const unavailable = isError && isTripUnavailable(error);
  const bookings = unavailable ? undefined : data;

  return {
    bookings,
    isLoading: isPending && !unavailable,
    unavailable,
    failed: isError && !data && !unavailable,
    isRefreshing: Boolean(bookings) && isFetching,
    refreshFailed: Boolean(bookings) && isError && !isFetching,
    verified: Boolean(bookings) && answers > answersAtOpen,
    refetch: () => void refetch(),
  };
}

export type ExpenseOption = { id: string; title: string };

/**
 * The titles of the trip's live expenses, for choosing what a booking points to. The expenses are
 * read from the finance API, but only `id` and `description` are kept: no amount, payer or share
 * ever reaches this cache.
 */
export function useExpenseOptions(tripId: string, { enabled = true } = {}) {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: bookingKeys.expenseOptions(userId, tripId),
    queryFn: async ({ signal }): Promise<ExpenseOption[]> => {
      try {
        const expenses = await getExpenses(tripId, signal, userId as string);
        return expenses.map((e) => ({ id: e.id, title: e.description }));
      } catch (error) {
        if (isTripUnavailable(error)) dropUnavailableTrip(queryClient, userId, tripId);
        throw error;
      }
    },
    enabled: enabled && userId !== null,
  });
  return {
    options: query.data,
    failed: query.isError && !query.data,
    loading: query.isPending && !query.isError,
    refetch: () => void query.refetch(),
  };
}
