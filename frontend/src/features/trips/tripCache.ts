import type { QueryClient } from '@tanstack/react-query';

import type { TripDto } from '@/api/trips';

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

/** Takes a trip out of the list (the detail entry is handled by the caller, see `useDeleteTrip`). */
export function dropFromList(client: QueryClient, owner: string | null, id: string): void {
  client.setQueryData<TripDto[]>(tripKeys.list(owner), (old) =>
    old ? old.filter((t) => t.id !== id) : undefined,
  );
}
