import { useMutationState, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import {
  addItem,
  createChecklist,
  deleteChecklist,
  deleteItem,
  renameChecklist,
  reorderChecklists,
  reorderItems,
  setItemCompletion,
  updateItem,
  type ChecklistDto,
  type ChecklistItemDto,
  type ItemChanges,
  type NewChecklistInput,
  type NewItemInput,
} from '@/api/checklists';
import { ApiError } from '@/api/client';
import { isTripUnavailable, isUncertainOutcome } from '@/api/describeError';
import { useAuth } from '@/features/auth/AuthProvider';
import { memberKeys } from '@/features/members/memberKeys';
import { dropUnavailableTrip } from '@/features/trips/tripCache';

import {
  addList,
  checklistKeys,
  checklistWriteKeys,
  orderItems,
  orderLists,
  putItem,
  removeItem,
  removeList,
  renameList,
  targets,
} from './checklistCache';
import { fetchChecklists } from './useChecklists';

/**
 * - `done`: the server accepted it and the cache says so.
 * - `missing`: 404, the checklist or the item is gone.
 * - `failed`: refused, nothing was written.
 * - `uncertain`: no usable answer, so it may or may not have happened. Nothing is sent again.
 * - `unavailable`: the trip is not there for this account.
 * - `ignored`: a second press while one runs, or the account changed: nothing to report.
 *
 * `latest`: what the one read after a problem found (undefined: not read, or the read failed).
 */
export type Outcome<T = void> =
  | { kind: 'done'; value: T }
  | { kind: 'missing'; error: unknown; latest?: ChecklistDto[] }
  | { kind: 'failed'; error: unknown; latest?: ChecklistDto[] }
  | { kind: 'uncertain'; latest?: ChecklistDto[] }
  | { kind: 'unavailable' }
  | { kind: 'ignored' };

const httpError = (error: unknown, status: number): ApiError | null =>
  error instanceof ApiError && error.kind === 'http' && error.status === status ? error : null;

type Write<T> = {
  send: (owner: string) => Promise<T>;
  /** What the cache learns from the server's answer. */
  apply: (client: QueryClient, owner: string, value: T) => void;
};

/**
 * Every write on a trip's checklists. No optimistic updates and no automatic retries: the cache
 * changes only after the server says so. One write per target at a time, tracked in the mutation
 * cache so a rebuilt screen cannot send a second one. Every write carries the user it was started
 * for; an answer for another account is `ignored`.
 */
export function useChecklistWrites(tripId: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const currentUser = useRef(userId);
  useEffect(() => {
    currentUser.current = userId;
  }, [userId]);

  const running = useMutationState({
    filters: { mutationKey: checklistWriteKeys.trip(userId, tripId), status: 'pending' },
    select: (mutation) => mutation.options.mutationKey?.[3] as string,
  });

  /**
   * The authoritative read after a write that did not end cleanly. It is a request of its own, not
   * a query fetch: a cancelled query fetch resolves with the old data, which would pass for a read.
   */
  const readAgain = useCallback(
    async (owner: string): Promise<ChecklistDto[] | 'gone' | undefined> => {
      const queryKey = checklistKeys.trip(owner, tripId);
      // Sign-out or an account change clears the writes: then there is nobody to read for.
      const mine = checklistWriteKeys.trip(owner, tripId);
      if (queryClient.isMutating({ mutationKey: mine }) === 0) return undefined;
      try {
        // A read that started before the write could answer with the old state.
        await queryClient.cancelQueries({ queryKey, exact: true });
        const before = queryClient.getQueryState(queryKey)?.dataUpdateCount;
        const lists = await fetchChecklists(queryClient, owner, tripId);
        if (queryClient.getQueryState(queryKey)?.dataUpdateCount === before) {
          queryClient.setQueryData<ChecklistDto[]>(queryKey, (old) => (old ? lists : undefined));
        } else {
          // The list changed meanwhile: which of the two is newer only the server knows.
          void queryClient.invalidateQueries({ queryKey, exact: true });
        }
        return lists;
      } catch (error) {
        return isTripUnavailable(error) ? 'gone' : undefined;
      }
    },
    [queryClient, tripId],
  );

  /** After a confirmed answer: apply it, then read the list again. */
  const settle = useCallback(
    async (owner: string, apply: () => void) => {
      const queryKey = checklistKeys.trip(owner, tripId);
      await queryClient.cancelQueries({ queryKey, exact: true });
      apply();
      void queryClient.invalidateQueries({ queryKey, exact: true });
    },
    [queryClient, tripId],
  );

  const perform = useCallback(
    async <T>(owner: string, { send, apply }: Write<T>, gone: () => void): Promise<Outcome<T>> => {
      try {
        const value = await send(owner);
        await settle(owner, () => apply(queryClient, owner, value));
        return { kind: 'done', value };
      } catch (error) {
        const notFound = httpError(error, 404);
        if (
          notFound?.code === 'checklist_not_found' ||
          notFound?.code === 'checklist_item_not_found'
        ) {
          await settle(owner, gone);
          return { kind: 'missing', error };
        }
        // A 404 without one of those codes is about the trip itself.
        if (notFound) {
          dropUnavailableTrip(queryClient, owner, tripId);
          return { kind: 'unavailable' };
        }
        const uncertain = isUncertainOutcome(error);
        // 403 and 409: what is on screen is not what the server has.
        const stale = httpError(error, 403) !== null || httpError(error, 409) !== null;
        if (!uncertain && !stale) return { kind: 'failed', error };
        if (httpError(error, 409)?.code === 'assignee_not_member') {
          void queryClient.invalidateQueries({ queryKey: memberKeys.list(owner, tripId) });
        }
        const latest = await readAgain(owner);
        if (latest === 'gone') return { kind: 'unavailable' };
        return uncertain ? { kind: 'uncertain', latest } : { kind: 'failed', error, latest };
      }
    },
    [queryClient, readAgain, settle, tripId],
  );

  const run = useCallback(
    async <T>(target: string, write: Write<T>, gone: (owner: string) => void = () => {}) => {
      const owner = userId;
      if (owner === null) {
        return {
          kind: 'failed',
          error: new ApiError('session_expired', 0, 'No signed-in user to act for.'),
        } as Outcome<T>;
      }
      const ignored: Outcome<T> = { kind: 'ignored' };
      const mutationKey = checklistWriteKeys.target(owner, tripId, target);
      // The press may come from a dialog opened before the account changed.
      if (currentUser.current !== owner) return ignored;
      if (queryClient.isMutating({ mutationKey, exact: true }) > 0) return ignored;
      const mutations = queryClient.getMutationCache();
      const mutation = mutations.build<Outcome<T>, Error, void, unknown>(queryClient, {
        mutationKey,
        mutationFn: () => perform(owner, write, () => gone(owner)),
        retry: 0,
        // Never paused offline to be sent later on its own: it is sent now or it fails.
        networkMode: 'always',
      });
      const outcome = await mutation.execute(undefined);
      // Signed out or another account: the caches were cleared and nobody wants this answer.
      if (currentUser.current !== owner || !mutations.getAll().includes(mutation as never)) {
        return ignored;
      }
      return outcome;
    },
    [perform, queryClient, tripId, userId],
  );

  const actions = useMemo(
    () => ({
      createList: (input: NewChecklistInput) =>
        run<ChecklistDto>(targets.create, {
          send: (owner) => createChecklist(tripId, input, owner),
          apply: (client, owner, list) => addList(client, owner, tripId, list),
        }),
      renameList: (listId: string, input: { version: number; title: string }) =>
        run<ChecklistDto>(
          targets.list(listId),
          {
            send: (owner) => renameChecklist(tripId, listId, input, owner),
            apply: (client, owner, list) => renameList(client, owner, tripId, list),
          },
          (owner) => removeList(queryClient, owner, tripId, listId),
        ),
      deleteList: (listId: string) =>
        run<void>(
          targets.list(listId),
          {
            send: (owner) => deleteChecklist(tripId, listId, owner),
            apply: (client, owner) => removeList(client, owner, tripId, listId),
          },
          (owner) => removeList(queryClient, owner, tripId, listId),
        ),
      reorderLists: (ids: string[]) =>
        run<void>(targets.order, {
          send: (owner) => reorderChecklists(tripId, ids, owner),
          apply: (client, owner) => orderLists(client, owner, tripId, ids),
        }),
      addItem: (listId: string, input: NewItemInput) =>
        run<ChecklistItemDto>(
          targets.add(listId),
          {
            send: (owner) => addItem(tripId, listId, input, owner),
            apply: (client, owner, item) => putItem(client, owner, tripId, listId, item),
          },
          (owner) => removeList(queryClient, owner, tripId, listId),
        ),
      updateItem: (listId: string, itemId: string, input: ItemChanges & { version: number }) =>
        run<ChecklistItemDto>(
          targets.item(itemId),
          {
            send: (owner) => updateItem(tripId, listId, itemId, input, owner),
            apply: (client, owner, item) => putItem(client, owner, tripId, listId, item),
          },
          (owner) => removeItem(queryClient, owner, tripId, listId, itemId),
        ),
      setCompletion: (listId: string, itemId: string, completed: boolean) =>
        run<ChecklistItemDto>(
          targets.item(itemId),
          {
            send: (owner) => setItemCompletion(tripId, listId, itemId, completed, owner),
            apply: (client, owner, item) => putItem(client, owner, tripId, listId, item),
          },
          (owner) => removeItem(queryClient, owner, tripId, listId, itemId),
        ),
      deleteItem: (listId: string, itemId: string) =>
        run<void>(
          targets.item(itemId),
          {
            send: (owner) => deleteItem(tripId, listId, itemId, owner),
            apply: (client, owner) => removeItem(client, owner, tripId, listId, itemId),
          },
          (owner) => removeItem(queryClient, owner, tripId, listId, itemId),
        ),
      reorderItems: (listId: string, ids: string[]) =>
        run<void>(
          targets.itemOrder(listId),
          {
            send: (owner) => reorderItems(tripId, listId, ids, owner),
            apply: (client, owner) => orderItems(client, owner, tripId, listId, ids),
          },
          (owner) => removeList(queryClient, owner, tripId, listId),
        ),
    }),
    [queryClient, run, tripId],
  );

  /** The targets (see `targets`) with a write in flight. */
  const busy = useMemo(() => new Set(running), [running]);

  return { ...actions, busy };
}
