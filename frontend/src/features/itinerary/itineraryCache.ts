import type { QueryClient } from '@tanstack/react-query';

import type { ActivityDto } from '@/api/activities';

/**
 * The itinerary cache of one user's trip. Like `tripCache`, every function takes the user the
 * request was made for, and updaters only change entries that exist, so an answer that arrives
 * after sign-out or an account change cannot bring the previous user's data back.
 */

export const itineraryKeys = {
  trip: (userId: string | null, tripId: string) => ['itinerary', userId, 'trip', tripId] as const,
};

/** Keys of the writes in the mutation cache: what is running survives a screen being rebuilt. */
export const itineraryWriteKeys = {
  trip: (userId: string | null, tripId: string) => ['itinerary-write', userId, tripId] as const,
  target: (userId: string | null, tripId: string, target: string) =>
    ['itinerary-write', userId, tripId, target] as const,
};

/** Puts an activity the server just returned into the list (new or replaced). */
export function putActivity(client: QueryClient, owner: string, activity: ActivityDto): void {
  client.setQueryData<ActivityDto[]>(itineraryKeys.trip(owner, activity.tripId), (old) => {
    if (!old) return undefined;
    return old.some((a) => a.id === activity.id)
      ? old.map((a) => (a.id === activity.id ? activity : a))
      : [...old, activity];
  });
}

/** An order the server accepted: each activity's position is its place in the list. */
export function applyOrder(
  client: QueryClient,
  owner: string,
  tripId: string,
  activityIds: string[],
): void {
  client.setQueryData<ActivityDto[]>(itineraryKeys.trip(owner, tripId), (old) =>
    old?.map((a) => {
      const position = activityIds.indexOf(a.id);
      return position < 0 ? a : { ...a, position };
    }),
  );
}

export function removeActivity(
  client: QueryClient,
  owner: string,
  tripId: string,
  activityId: string,
): void {
  client.setQueryData<ActivityDto[]>(itineraryKeys.trip(owner, tripId), (old) =>
    old?.filter((a) => a.id !== activityId),
  );
}

/**
 * Forgets a trip's itinerary (deleted, left, access lost, or joined again). Only an entry no screen
 * is reading is removed: removing one under an enabled observer would just make it ask again. A
 * screen that finds the trip gone stops reading first and then calls this.
 */
export function dropItinerary(client: QueryClient, owner: string | null, tripId: string): void {
  client.removeQueries({ queryKey: itineraryKeys.trip(owner, tripId), type: 'inactive' });
}
