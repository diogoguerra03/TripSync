import type { QueryClient } from '@tanstack/react-query';

import type { Area } from './protocol';

/**
 * The writes of this app that do not run through a keyed mutation (members, invitations, the trip):
 * while one is held, remote changes of its areas wait, so that a read cannot land in the middle.
 */
type Holds = { counts: Map<string, number>; listeners: Set<() => void> };

const holds = new WeakMap<QueryClient, Holds>();

function of(client: QueryClient): Holds {
  let found = holds.get(client);
  if (!found) {
    found = { counts: new Map(), listeners: new Set() };
    holds.set(client, found);
  }
  return found;
}

const id = (userId: string | null, tripId: string, area: Area) => `${userId}:${tripId}:${area}`;

/** Returns the release, which is safe to call twice. */
export function holdUpdates(
  client: QueryClient,
  userId: string | null,
  tripId: string,
  areas: readonly Area[],
): () => void {
  const { counts, listeners } = of(client);
  const keys = areas.map((area) => id(userId, tripId, area));
  keys.forEach((key) => counts.set(key, (counts.get(key) ?? 0) + 1));
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const key of keys) {
      const left = (counts.get(key) ?? 1) - 1;
      if (left > 0) counts.set(key, left);
      else counts.delete(key);
    }
    listeners.forEach((listener) => listener());
  };
}

export function isHeld(client: QueryClient, userId: string, tripId: string, area: Area): boolean {
  return of(client).counts.has(id(userId, tripId, area));
}

export function onRelease(client: QueryClient, listener: () => void): () => void {
  const { listeners } = of(client);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
