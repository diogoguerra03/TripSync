import { getTripStatus } from './dates';
import { formatTripTiming } from './format';
import type { Trip, TripWithStatus } from './types';

/**
 * Derives each trip's status for `now`, then splits into the three groups My Trips shows:
 * `active` (today is one of its days; the one that ends first leads), `upcoming` (soonest start
 * first) and `past` (most recent start first). Each trip also carries `timing`, where it stands
 * today in a few words. Trips with untrustworthy dates count as upcoming (see `getTripStatus`).
 * Pure: the caller supplies the clock.
 */
export function partitionTrips(
  trips: Trip[],
  now: Date,
): { active: TripWithStatus[]; upcoming: TripWithStatus[]; past: TripWithStatus[] } {
  const withStatus: TripWithStatus[] = trips.map((trip) => ({
    ...trip,
    status: getTripStatus(trip.startDate, trip.endDate, now),
    timing: formatTripTiming(trip.startDate, trip.endDate, now),
  }));
  const byStart = (a: TripWithStatus, b: TripWithStatus) => a.startDate.localeCompare(b.startDate);
  const byEnd = (a: TripWithStatus, b: TripWithStatus) =>
    a.endDate.localeCompare(b.endDate) || byStart(a, b);
  return {
    active: withStatus.filter((t) => t.status === 'active').sort(byEnd),
    upcoming: withStatus.filter((t) => t.status === 'upcoming').sort(byStart),
    past: withStatus.filter((t) => t.status === 'past').sort((a, b) => byStart(b, a)),
  };
}
