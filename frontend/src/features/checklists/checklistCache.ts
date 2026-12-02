import type { QueryClient } from '@tanstack/react-query';

import type { ChecklistDto, ChecklistItemDto } from '@/api/checklists';

/**
 * The checklist cache of one user's trip. Like `itineraryCache`, every function takes the user the
 * request was made for, and updaters only change entries that exist, so an answer that arrives
 * after sign-out or an account change cannot bring the previous user's data back.
 */

export const checklistKeys = {
  trip: (userId: string | null, tripId: string) => ['checklists', userId, 'trip', tripId] as const,
};

/** Keys of the writes in the mutation cache: what is running survives a screen being rebuilt. */
export const checklistWriteKeys = {
  trip: (userId: string | null, tripId: string) => ['checklist-write', userId, tripId] as const,
  target: (userId: string | null, tripId: string, target: string) =>
    ['checklist-write', userId, tripId, target] as const,
};

/** What a write is about: one at a time per target. */
export const targets = {
  create: 'new',
  order: 'order',
  list: (listId: string) => `list:${listId}`,
  add: (listId: string) => `add:${listId}`,
  itemOrder: (listId: string) => `order:${listId}`,
  item: (itemId: string) => `item:${itemId}`,
};

function patch(
  client: QueryClient,
  owner: string,
  tripId: string,
  change: (lists: ChecklistDto[]) => ChecklistDto[],
) {
  client.setQueryData<ChecklistDto[]>(checklistKeys.trip(owner, tripId), (old) =>
    old ? change(old) : undefined,
  );
}

function patchList(
  client: QueryClient,
  owner: string,
  tripId: string,
  listId: string,
  change: (list: ChecklistDto) => ChecklistDto,
) {
  patch(client, owner, tripId, (lists) => lists.map((l) => (l.id === listId ? change(l) : l)));
}

/** A checklist the server just created: last in order. */
export function addList(client: QueryClient, owner: string, tripId: string, list: ChecklistDto) {
  patch(client, owner, tripId, (lists) => [...lists.filter((l) => l.id !== list.id), list]);
}

/**
 * A rename the server accepted. Only the title and its version are taken: the items of that answer
 * may be older than ticks that have been answered since.
 */
export function renameList(client: QueryClient, owner: string, tripId: string, list: ChecklistDto) {
  patchList(client, owner, tripId, list.id, (old) =>
    list.version < old.version ? old : { ...old, title: list.title, version: list.version },
  );
}

export function removeList(client: QueryClient, owner: string, tripId: string, listId: string) {
  patch(client, owner, tripId, (lists) => lists.filter((l) => l.id !== listId));
}

/** New or replaced. An answer older than what is cached (by version) changes nothing. */
export function putItem(
  client: QueryClient,
  owner: string,
  tripId: string,
  listId: string,
  item: ChecklistItemDto,
) {
  patchList(client, owner, tripId, listId, (list) => ({
    ...list,
    items: list.items.some((i) => i.id === item.id)
      ? list.items.map((i) => (i.id === item.id && item.version >= i.version ? item : i))
      : [...list.items, item],
  }));
}

export function removeItem(
  client: QueryClient,
  owner: string,
  tripId: string,
  listId: string,
  itemId: string,
) {
  patchList(client, owner, tripId, listId, (list) => ({
    ...list,
    items: list.items.filter((i) => i.id !== itemId),
  }));
}

/** By the ids the server accepted; anything not named keeps its place after them. */
function ordered<T extends { id: string }>(values: T[], ids: string[]): T[] {
  const at = (value: T) => {
    const index = ids.indexOf(value.id);
    return index < 0 ? ids.length : index;
  };
  return [...values].sort((a, b) => at(a) - at(b));
}

export function orderLists(client: QueryClient, owner: string, tripId: string, ids: string[]) {
  patch(client, owner, tripId, (lists) => ordered(lists, ids));
}

export function orderItems(
  client: QueryClient,
  owner: string,
  tripId: string,
  listId: string,
  ids: string[],
) {
  patchList(client, owner, tripId, listId, (list) => ({
    ...list,
    items: ordered(list.items, ids),
  }));
}

/**
 * After something that changes assignments or who may delete (a member removed, ownership
 * transferred): a read on its way may predate it, so it is cancelled, and the list is read again.
 */
export async function refreshChecklists(
  client: QueryClient,
  owner: string | null,
  tripId: string,
): Promise<void> {
  const queryKey = checklistKeys.trip(owner, tripId);
  await client.cancelQueries({ queryKey, exact: true });
  await client.invalidateQueries({ queryKey, exact: true });
}

/**
 * Forgets a trip's checklists (deleted, left, access lost, or joined again). Only an entry no
 * screen is reading is removed, see `dropItinerary`.
 */
export function dropChecklists(client: QueryClient, owner: string | null, tripId: string): void {
  client.removeQueries({ queryKey: checklistKeys.trip(owner, tripId), type: 'inactive' });
}
