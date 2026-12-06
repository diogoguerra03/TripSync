import type { QueryClient } from '@tanstack/react-query';

import type { TripDto } from '@/api/trips';
import { dropBookings } from '@/features/bookings/bookingCache';
import { dropChecklists } from '@/features/checklists/checklistCache';
import { dropFinance } from '@/features/expenses/financeCache';
import { dropItinerary } from '@/features/itinerary/itineraryCache';
import { dropRoutes } from '@/features/itinerary/routeCache';
import { dropInsights } from '@/features/planning/planningCache';

import { tripKeys } from './useTrips';

/**
 * Cache edits for one user's trips. Every function takes the user id the request was made for (not
 * whoever is signed in now) and only ever changes entries that already exist: `setQueryData`
 * with an updater that returns `undefined` creates nothing, so an answer that arrives after the
 * cache was cleared (sign-out, other account) cannot bring the previous user's data back.
 */

/** Puts a trip the server just returned into its detail entry and into the list. */
export function putTrip(client: QueryClient, owner: string | null, trip: TripDto): void {
  client.setQueryData<TripDto>(tripKeys.detail(owner, trip.id), (old) => (old ? trip : undefined));
  client.setQueryData<TripDto[]>(tripKeys.list(owner), (old) =>
    old ? old.map((t) => (t.id === trip.id ? trip : t)) : undefined,
  );
}

/**
 * Takes a trip that is gone for this account (deleted, left, or not accessible) out of the list,
 * and forgets its itinerary, routes, expenses and checklists. The detail entry is handled by the caller, see `useDeleteTrip`.
 */
export function dropFromList(client: QueryClient, owner: string | null, id: string): void {
  client.setQueryData<TripDto[]>(tripKeys.list(owner), (old) =>
    old ? old.filter((t) => t.id !== id) : undefined,
  );
  dropItinerary(client, owner, id);
  dropRoutes(client, owner, id);
  dropInsights(client, owner, id);
  dropFinance(client, owner, id);
  dropChecklists(client, owner, id);
  dropBookings(client, owner, id);
}

/**
 * The server said this trip is not there for this account (404 on something that belongs to it):
 * it leaves the list, and the list and the trip's own entry are read again, so the details screen
 * ends up on its "trip not found" state through the same path as a 404 on the trip itself.
 */
export function dropUnavailableTrip(client: QueryClient, owner: string | null, id: string): void {
  dropFromList(client, owner, id);
  void client.invalidateQueries({ queryKey: tripKeys.list(owner) });
  void client.invalidateQueries({ queryKey: tripKeys.detail(owner, id) });
}
