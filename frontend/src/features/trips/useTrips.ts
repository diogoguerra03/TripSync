import { useMemo } from 'react';

import { useIsReady } from '@/theme';

import { mockTrips } from './mockTrips';
import { partitionTrips } from './partitionTrips';
import type { TripWithStatus } from './types';

export type TripsResult = {
  upcoming: TripWithStatus[];
  past: TripWithStatus[];
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
};

const noop = () => {};

/**
 * Mock data source with the shape of a future server-state hook (TanStack Query).
 * Status (upcoming/past) is derived from the trip dates, never stored.
 *
 * The clock is read only once the app is ready (after web hydration). Until then the hook reports
 * `isLoading`, so the static HTML never contains a date-dependent classification from build time.
 */
export function useTrips(): TripsResult {
  const isReady = useIsReady();

  return useMemo(() => {
    if (!isReady) {
      return { upcoming: [], past: [], isLoading: true, error: null, refetch: noop };
    }

    return {
      ...partitionTrips(mockTrips, new Date()),
      isLoading: false,
      error: null,
      refetch: noop,
    };
  }, [isReady]);
}
