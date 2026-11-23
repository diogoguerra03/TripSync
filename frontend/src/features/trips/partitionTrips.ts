import { getTripStatus } from './dates';
import type { Trip, TripWithStatus } from './types';

/**
 * Derives each trip's status for `now`, then splits into the "Upcoming" section (soonest start
 * first) and "Past" (most recent start first). A trip in progress (`active`) belongs to the first
 * section, which is the list of trips that are not over: it sorts first there, since it started
 * earliest, and its card says "Active". Trips with untrustworthy dates count as upcoming (see
 * `getTripStatus`). Pure: the caller supplies the clock.
 */
export function partitionTrips(
  trips: Trip[],
  now: Date,
): { upcoming: TripWithStatus[]; past: TripWithStatus[] } {
  const withStatus: TripWithStatus[] = trips.map((trip) => ({
    ...trip,
    status: getTripStatus(trip.startDate, trip.endDate, now),
  }));
  const byStart = (a: TripWithStatus, b: TripWithStatus) => a.startDate.localeCompare(b.startDate);
  return {
    upcoming: withStatus.filter((t) => t.status !== 'past').sort(byStart),
    past: withStatus.filter((t) => t.status === 'past').sort((a, b) => byStart(b, a)),
  };
}
