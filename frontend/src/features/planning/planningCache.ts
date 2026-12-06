import type { QueryClient } from '@tanstack/react-query';

/**
 * The insights of one user's trip, and the wait the server asked for before another day-order
 * suggestion. Suggestions themselves are never cached: they live in the dialog that asked.
 */
export const insightKeys = {
  trip: (userId: string | null, tripId: string) => ['insights', userId, tripId] as const,
};

/** The server's limit is per account, not per trip. */
export const dayOrderKeys = {
  wait: (userId: string | null) => ['day-order', userId, '#wait'] as const,
};

/** Forgets a trip's insights (deleted, left, access lost, or joined again). */
export function dropInsights(client: QueryClient, owner: string | null, tripId: string): void {
  client.removeQueries({ queryKey: insightKeys.trip(owner, tripId), type: 'inactive' });
}
