import { ApiError, apiFetch } from './client';
import { withDeadline } from './deadline';

/** The server's limits (`ChecklistService`). It stays the authority on each of them. */
export const MAX_CHECKLISTS = 20;
export const MAX_ITEMS_PER_CHECKLIST = 100;
export const MAX_ITEMS_PER_TRIP = 500;
export const CHECKLIST_TITLE_MAX = 100;
export const ITEM_TITLE_MAX = 200;

export type ChecklistItemDto = {
  id: string;
  title: string;
  assigneeUserId: string | null;
  completed: boolean;
  /** UTC instant, or null while not completed. */
  completedAt: string | null;
  /** Of the title and assignee only: completion and order do not move it. */
  version: number;
};

export type ChecklistDto = {
  id: string;
  title: string;
  /** Of the title only. */
  version: number;
  /** What this account could do when the list was read: the server checks again. */
  canDelete: boolean;
  items: ChecklistItemDto[];
};

export type NewChecklistInput = { title: string; items?: { title: string }[] };
export type NewItemInput = { title: string; assigneeUserId?: string | null };
/** An absent key keeps the value; `assigneeUserId: null` unassigns. */
export type ItemChanges = { title?: string; assigneeUserId?: string | null };

/** Each write is bounded overall, like the other writes (see `withDeadline`). */
export const CHECKLIST_WRITE_DEADLINE_MS = 20_000;

function unreadable(): ApiError {
  return new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

const textOrNull = (value: unknown) => value === null || typeof value === 'string';

function asItem(value: unknown): ChecklistItemDto {
  const item = record(value);
  if (
    !item ||
    typeof item.id !== 'string' ||
    typeof item.title !== 'string' ||
    !textOrNull(item.assigneeUserId) ||
    typeof item.completed !== 'boolean' ||
    !textOrNull(item.completedAt) ||
    typeof item.version !== 'number'
  ) {
    throw unreadable();
  }
  return item as ChecklistItemDto;
}

function asChecklist(value: unknown): ChecklistDto {
  const list = record(value);
  if (
    !list ||
    typeof list.id !== 'string' ||
    typeof list.title !== 'string' ||
    typeof list.version !== 'number' ||
    typeof list.canDelete !== 'boolean' ||
    !Array.isArray(list.items)
  ) {
    throw unreadable();
  }
  return { ...(list as ChecklistDto), items: list.items.map(asItem) };
}

const base = (tripId: string) => `/trips/${encodeURIComponent(tripId)}/checklists`;
const one = (tripId: string, listId: string) => `${base(tripId)}/${encodeURIComponent(listId)}`;
const oneItem = (tripId: string, listId: string, itemId: string) =>
  `${one(tripId, listId)}/items/${encodeURIComponent(itemId)}`;

/** GET: every checklist of the trip with its items, in order, from one snapshot. */
export async function listChecklists(
  tripId: string,
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<ChecklistDto[]> {
  const body = await apiFetch<unknown>(base(tripId), { signal, expectUserId });
  const items = record(body)?.items;
  if (!Array.isArray(items)) throw unreadable();
  return items.map(asChecklist);
}

/** One write, once: it is never retried. */
function write(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  expectUserId: string,
  json?: unknown,
): Promise<unknown> {
  return withDeadline(
    (signal) => apiFetch<unknown>(path, { method, json, signal, expectUserId }),
    undefined,
    CHECKLIST_WRITE_DEADLINE_MS,
  );
}

/** POST. A checklist and its first items, all or nothing. No idempotency key. */
export async function createChecklist(tripId: string, input: NewChecklistInput, user: string) {
  return asChecklist(await write(base(tripId), 'POST', user, input));
}

/** PATCH. A stale `version` answers 409 `checklist_changed`. */
export async function renameChecklist(
  tripId: string,
  listId: string,
  input: { version: number; title: string },
  user: string,
) {
  return asChecklist(await write(one(tripId, listId), 'PATCH', user, input));
}

/** DELETE: 204. Owner or creator only (403 otherwise). */
export async function deleteChecklist(tripId: string, listId: string, user: string) {
  await write(one(tripId, listId), 'DELETE', user);
}

/** PUT: 204. The ids must be all of the trip's checklists, else 409 `checklists_changed`. */
export async function reorderChecklists(tripId: string, checklistIds: string[], user: string) {
  await write(`${base(tripId)}/order`, 'PUT', user, { checklistIds });
}

/** POST. No idempotency key. */
export async function addItem(tripId: string, listId: string, input: NewItemInput, user: string) {
  return asItem(await write(`${one(tripId, listId)}/items`, 'POST', user, input));
}

/** PATCH. A stale `version` answers 409 `checklist_item_changed`. */
export async function updateItem(
  tripId: string,
  listId: string,
  itemId: string,
  input: ItemChanges & { version: number },
  user: string,
) {
  return asItem(await write(oneItem(tripId, listId, itemId), 'PATCH', user, input));
}

/** PUT: sets (never toggles) completion; there is no version. */
export async function setItemCompletion(
  tripId: string,
  listId: string,
  itemId: string,
  completed: boolean,
  user: string,
) {
  const path = `${oneItem(tripId, listId, itemId)}/completion`;
  return asItem(await write(path, 'PUT', user, { completed }));
}

/** DELETE: 204, no version. */
export async function deleteItem(tripId: string, listId: string, itemId: string, user: string) {
  await write(oneItem(tripId, listId, itemId), 'DELETE', user);
}

/** PUT: 204. The ids must be all of the checklist's items, else 409 `checklist_items_changed`. */
export async function reorderItems(
  tripId: string,
  listId: string,
  itemIds: string[],
  user: string,
) {
  await write(`${one(tripId, listId)}/items/order`, 'PUT', user, { itemIds });
}
