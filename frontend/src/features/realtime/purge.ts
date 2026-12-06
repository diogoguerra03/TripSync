import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

import type { TripDto } from '@/api/trips';
import { bookingKeys, bookingWriteKeys } from '@/features/bookings/bookingCache';
import { checklistKeys, checklistWriteKeys } from '@/features/checklists/checklistCache';
import { financeKeys } from '@/features/expenses/financeCache';
import { itineraryKeys, itineraryWriteKeys } from '@/features/itinerary/itineraryCache';
import { routeKeys } from '@/features/itinerary/routeCache';
import { memberKeys } from '@/features/members/memberKeys';
import { insightKeys } from '@/features/planning/planningCache';
import { tripKeys } from '@/features/trips/useTrips';

import { memberWriteKey, tripWriteKey } from './writeKeys';

/**
 * Everything cached that holds content of one trip. Unsettled financial submissions
 * (`finance-pending`) and their device markers stay: losing access says nothing about what was sent.
 */
function contentKeys(userId: string, tripId: string): QueryKey[] {
  return [
    tripKeys.detail(userId, tripId),
    // Also the prefix of the owner's invitation lists.
    memberKeys.list(userId, tripId),
    itineraryKeys.trip(userId, tripId),
    routeKeys.trip(userId, tripId),
    insightKeys.trip(userId, tripId),
    financeKeys.trip(userId, tripId),
    financeKeys.prepare(userId, tripId),
    bookingKeys.trip(userId, tripId),
    bookingKeys.expenseOptions(userId, tripId),
    checklistKeys.trip(userId, tripId),
  ];
}

function writePrefixes(userId: string, tripId: string): QueryKey[] {
  return [
    itineraryWriteKeys.trip(userId, tripId),
    financeKeys.writes(userId, tripId),
    bookingWriteKeys.trip(userId, tripId),
    checklistWriteKeys.trip(userId, tripId),
    memberWriteKey(userId, tripId),
    tripWriteKey(userId, tripId),
  ];
}

const startsWith = (key: QueryKey | undefined, prefix: QueryKey) =>
  key !== undefined && prefix.every((part, i) => key[i] === part);

/**
 * This account is out of the trip: what is cached of it goes, on screen or not, including finished
 * writes and their answers. Running reads are cancelled and removed, so their answers go nowhere.
 * The screens must be taken down at the same time, or they would ask again.
 */
export function purgeTrip(client: QueryClient, userId: string, tripId: string): void {
  const list = tripKeys.list(userId);
  void client.cancelQueries({ queryKey: list, exact: true });
  client.setQueryData<TripDto[]>(list, (old) => old?.filter((trip) => trip.id !== tripId));
  void client.invalidateQueries({ queryKey: list, exact: true, refetchType: 'none' });
  for (const queryKey of contentKeys(userId, tripId)) {
    void client.cancelQueries({ queryKey });
    client.removeQueries({ queryKey });
  }
  const mutations = client.getMutationCache();
  const prefixes = writePrefixes(userId, tripId);
  for (const mutation of mutations.getAll()) {
    if (prefixes.some((prefix) => startsWith(mutation.options.mutationKey, prefix))) {
      mutation.destroy();
      mutations.remove(mutation);
    }
  }
}

const kept = new WeakMap<QueryClient, Map<string, () => void>>();

/**
 * Until the trip is opened again: anything that puts content of it back (a late answer of a request
 * nothing could cancel) is removed again, also once the pages that lost it are gone.
 */
export function keepPurged(client: QueryClient, userId: string, tripId: string): void {
  const held = kept.get(client) ?? new Map<string, () => void>();
  kept.set(client, held);
  const id = `${userId}:${tripId}`;
  if (held.has(id)) return;
  const keys = contentKeys(userId, tripId);
  const cache = client.getQueryCache();
  held.set(
    id,
    cache.subscribe((event) => {
      const query = event.query as Query;
      if (event.type === 'removed' || query.state.data === undefined) return;
      if (keys.some((prefix) => startsWith(query.queryKey, prefix))) cache.remove(query);
    }),
  );
}

/** The trip is being looked at again: the server decides anew what may be read. */
export function releasePurged(client: QueryClient, userId: string, tripId: string): void {
  const held = kept.get(client);
  const id = `${userId}:${tripId}`;
  held?.get(id)?.();
  held?.delete(id);
}
