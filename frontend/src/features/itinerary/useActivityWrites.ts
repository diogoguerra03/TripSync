import { useMutationState, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import {
  createActivity,
  deleteActivity,
  reorderActivities,
  updateActivity,
  type ActivityChanges,
  type ActivityDto,
  type CreateActivityInput,
} from '@/api/activities';
import { ApiError } from '@/api/client';
import { applyDayOrder, type ApplyInput } from '@/api/dayOrder';
import { isTripUnavailable, isUncertainOutcome } from '@/api/describeError';
import { applySuggestions, type ApplicationInput } from '@/api/suggestions';
import { useAuth } from '@/features/auth/AuthProvider';
import { dropUnavailableTrip } from '@/features/trips/tripCache';
import { tripKeys } from '@/features/trips/useTrips';

import { markBookingsStale } from '@/features/bookings/bookingCache';
import {
  isAlreadyApplied,
  isLimitReached,
  staleReason,
  type StaleReason,
} from '@/features/suggestions/suggestionLogic';

import { isOrderedAs } from './grouping';
import {
  applyOrder,
  itineraryKeys,
  itineraryWriteKeys,
  putActivity,
  removeActivity,
} from './itineraryCache';
import { fetchActivities } from './useActivities';

/** Refused (nothing was written), nothing to report, or the trip is not there any more. */
type Common = { kind: 'failed'; error: unknown } | { kind: 'ignored' } | { kind: 'unavailable' };

/**
 * `uncertain`: no usable answer, so the write may or may not have happened. The itinerary was then
 * read once (`refreshed` says whether that worked). Nothing is ever sent again by itself.
 */
export type CreateOutcome =
  { kind: 'created'; activity: ActivityDto } | { kind: 'uncertain'; refreshed: boolean } | Common;

export type UpdateOutcome =
  | { kind: 'updated'; activity: ActivityDto }
  /** 409 `activity_changed`: someone else changed it first; nothing of this write was applied. */
  | { kind: 'conflict'; refreshed: boolean }
  /** 404 `activity_not_found`: the activity was deleted. */
  | { kind: 'missing' }
  /** `latest`: what the read found (null: the activity is gone; undefined: the read failed). */
  | { kind: 'uncertain'; refreshed: boolean; latest?: ActivityDto | null }
  | Common;

export type DeleteOutcome =
  | { kind: 'deleted' }
  | { kind: 'missing' }
  /** `present`: whether the read still found it (undefined: the read failed). */
  | { kind: 'uncertain'; refreshed: boolean; present?: boolean }
  | Common;

export type ReorderOutcome =
  | { kind: 'reordered' }
  /** 409 `itinerary_changed`: the group is not what was sent any more; nothing was applied. */
  | { kind: 'conflict'; refreshed: boolean }
  /** `applied`: whether the read found the order asked for (undefined: the read failed). */
  | { kind: 'uncertain'; refreshed: boolean; applied?: boolean }
  | Common;

/**
 * Applying a suggested order. `inPlace`: the day is already in that order, which says nothing about
 * who put it there or whether it is still the shorter one.
 */
export type ApplyOrderOutcome =
  | { kind: 'applied' }
  | { kind: 'inPlace' }
  /** 409 `itinerary_changed`: the day is not the one the suggestion was made from. */
  | { kind: 'conflict'; refreshed: boolean }
  /** 400: the server does not accept this order (any more). Nothing was applied. */
  | { kind: 'rejected'; refreshed: boolean }
  | { kind: 'uncertain'; refreshed: boolean; applied?: boolean }
  | Common;

/**
 * Adding suggested activities, all or none. `stale`: the server refused for good (expired, changed,
 * a place already there): nothing was added and these suggestions cannot be used again. `limit`: too
 * many for the itinerary; a smaller choice of the same suggestions can still work.
 */
export type AddSuggestionsOutcome =
  | { kind: 'added'; count: number }
  | { kind: 'alreadyApplied'; refreshed: boolean }
  | { kind: 'stale'; reason: StaleReason; refreshed: boolean }
  | { kind: 'limit' }
  | { kind: 'uncertain'; refreshed: boolean }
  | Common;

type Read = { kind: 'ok'; items: ActivityDto[] } | { kind: 'gone' } | { kind: 'failed' };

const isHttp = (error: unknown, status: number): error is ApiError =>
  error instanceof ApiError && error.kind === 'http' && error.status === status;
const isActivityMissing = (error: unknown) =>
  isHttp(error, 404) && error.code === 'activity_not_found';
/** A 404 on an activity request without that code is about the trip itself. */
const isTripGone = (error: unknown) => isHttp(error, 404) && !isActivityMissing(error);
const isConflict = (error: unknown) => isHttp(error, 409) && error.code === 'activity_changed';

/**
 * Create, edit, delete, reorder and apply of a trip's activities. No optimistic updates and no automatic retries:
 * the cache changes only after the server says so. One write per target (the activity, or "new") at
 * a time, tracked in the mutation cache so a rebuilt screen cannot send a second one. Every write
 * carries the user it was started for; an answer for another account is `ignored`.
 */
export function useActivityWrites(tripId: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const currentUser = useRef(userId);
  useEffect(() => {
    currentUser.current = userId;
  }, [userId]);

  const running = useMutationState({
    filters: { mutationKey: itineraryWriteKeys.trip(userId, tripId), status: 'pending' },
    select: (mutation) => mutation.options.mutationKey?.[3] as string,
  });

  const run = useCallback(
    async <T extends { kind: string }>(
      target: string,
      work: (owner: string) => Promise<T>,
    ): Promise<T | Common> => {
      const owner = userId;
      if (owner === null) {
        return {
          kind: 'failed',
          error: new ApiError('session_expired', 0, 'No signed-in user to act for.'),
        };
      }
      const mutationKey = itineraryWriteKeys.target(owner, tripId, target);
      // The press may come from a dialog opened before the account changed.
      if (currentUser.current !== owner) return { kind: 'ignored' };
      if (queryClient.isMutating({ mutationKey, exact: true }) > 0) return { kind: 'ignored' };
      const mutations = queryClient.getMutationCache();
      const mutation = mutations.build<T, Error, void, unknown>(queryClient, {
        mutationKey,
        mutationFn: () => work(owner),
        retry: 0,
        // Never paused offline to be sent later on its own: it is sent now or it fails.
        networkMode: 'always',
      });
      const outcome = await mutation.execute(undefined);
      // What a booking shows of its activity (the title, or that it is gone) is old after an edit
      // or a deletion: it is read again the next time the bookings are looked at.
      // Suggested activities are new ones: no booking points at them.
      if (target !== 'new' && target !== 'order' && target !== 'suggestions') {
        markBookingsStale(queryClient, owner, tripId);
      }
      // Signed out or another account: the caches were cleared and nobody wants this answer.
      if (currentUser.current !== owner || !mutations.getAll().includes(mutation as never)) {
        return { kind: 'ignored' };
      }
      return outcome;
    },
    [queryClient, tripId, userId],
  );

  /**
   * The authoritative read after a write that did not end cleanly. It is a request of its own, not
   * a query fetch: a cancelled query fetch resolves with the old data, which would pass for a read.
   */
  const readAgain = useCallback(
    async (owner: string): Promise<Read> => {
      if (currentUser.current !== owner) return { kind: 'failed' };
      const queryKey = itineraryKeys.trip(owner, tripId);
      try {
        // A read that started before the write could answer with the old state.
        await queryClient.cancelQueries({ queryKey, exact: true });
        const before = queryClient.getQueryState(queryKey)?.dataUpdateCount;
        const items = await fetchActivities(queryClient, owner, tripId);
        if (queryClient.getQueryState(queryKey)?.dataUpdateCount === before) {
          queryClient.setQueryData<ActivityDto[]>(queryKey, (old) => (old ? items : undefined));
        } else {
          // The list changed meanwhile: which of the two is newer only the server knows.
          void queryClient.invalidateQueries({ queryKey, exact: true });
        }
        return { kind: 'ok', items };
      } catch (error) {
        return isTripUnavailable(error) ? { kind: 'gone' } : { kind: 'failed' };
      }
    },
    [queryClient, tripId],
  );

  /** After a confirmed write: apply the server's answer, then read the list again. */
  const confirmed = useCallback(
    async (owner: string, apply: () => void) => {
      const queryKey = itineraryKeys.trip(owner, tripId);
      await queryClient.cancelQueries({ queryKey, exact: true });
      apply();
      void queryClient.invalidateQueries({ queryKey, exact: true });
    },
    [queryClient, tripId],
  );

  const refused = useCallback(
    (owner: string, error: unknown): Common => {
      if (isTripGone(error)) {
        dropUnavailableTrip(queryClient, owner, tripId);
        return { kind: 'unavailable' };
      }
      // The trip's dates may have moved since they were read.
      if (isHttp(error, 400) && error.fieldErrors.some((e) => e.field === 'date')) {
        void queryClient.invalidateQueries({ queryKey: tripKeys.detail(owner, tripId) });
      }
      return { kind: 'failed', error };
    },
    [queryClient, tripId],
  );

  /** Reads after an uncertain write; a trip found to be gone wins over everything else. */
  const reconcile = useCallback(
    async (owner: string) => {
      // Sign-out or an account change clears the writes (also those of a screen that has gone, whose
      // idea of the current user stopped updating): then there is nobody left to read for.
      const mine = itineraryWriteKeys.trip(owner, tripId);
      if (queryClient.isMutating({ mutationKey: mine }) === 0) {
        return { gone: false as const, items: undefined };
      }
      const read = await readAgain(owner);
      if (read.kind === 'gone') return { gone: true as const };
      return { gone: false as const, items: read.kind === 'ok' ? read.items : undefined };
    },
    [queryClient, readAgain, tripId],
  );

  const create = useCallback(
    (input: CreateActivityInput) =>
      run<CreateOutcome>('new', async (owner) => {
        try {
          const activity = await createActivity(tripId, input, owner);
          await confirmed(owner, () => putActivity(queryClient, owner, activity));
          return { kind: 'created', activity };
        } catch (error) {
          if (isUncertainOutcome(error)) {
            const read = await reconcile(owner);
            if (read.gone) return { kind: 'unavailable' };
            return { kind: 'uncertain', refreshed: read.items !== undefined };
          }
          if (isHttp(error, 409)) await readAgain(owner);
          return refused(owner, error);
        }
      }),
    [confirmed, queryClient, readAgain, reconcile, refused, run, tripId],
  );

  const update = useCallback(
    (activityId: string, version: number, changes: ActivityChanges) =>
      run<UpdateOutcome>(activityId, async (owner) => {
        try {
          const activity = await updateActivity(tripId, activityId, { ...changes, version }, owner);
          await confirmed(owner, () => putActivity(queryClient, owner, activity));
          return { kind: 'updated', activity };
        } catch (error) {
          if (isActivityMissing(error)) {
            await confirmed(owner, () => removeActivity(queryClient, owner, tripId, activityId));
            return { kind: 'missing' };
          }
          const conflict = isConflict(error);
          if (conflict || isUncertainOutcome(error)) {
            const read = await reconcile(owner);
            if (read.gone) return { kind: 'unavailable' };
            const refreshed = read.items !== undefined;
            if (conflict) return { kind: 'conflict', refreshed };
            const latest = read.items
              ? (read.items.find((a) => a.id === activityId) ?? null)
              : undefined;
            return { kind: 'uncertain', refreshed, latest };
          }
          return refused(owner, error);
        }
      }),
    [confirmed, queryClient, reconcile, refused, run, tripId],
  );

  const remove = useCallback(
    (activityId: string) =>
      run<DeleteOutcome>(activityId, async (owner) => {
        try {
          await deleteActivity(tripId, activityId, owner);
          await confirmed(owner, () => removeActivity(queryClient, owner, tripId, activityId));
          return { kind: 'deleted' };
        } catch (error) {
          if (isActivityMissing(error)) {
            await confirmed(owner, () => removeActivity(queryClient, owner, tripId, activityId));
            return { kind: 'missing' };
          }
          if (isUncertainOutcome(error)) {
            const read = await reconcile(owner);
            if (read.gone) return { kind: 'unavailable' };
            return {
              kind: 'uncertain',
              refreshed: read.items !== undefined,
              present: read.items?.some((a) => a.id === activityId),
            };
          }
          return refused(owner, error);
        }
      }),
    [confirmed, queryClient, reconcile, refused, run, tripId],
  );

  /** One at a time per trip (target "order"): a second one would be built on a stale order. */
  const reorder = useCallback(
    (date: string | null, activityIds: string[], expectedActivityIds?: string[]) =>
      run<ReorderOutcome>('order', async (owner) => {
        try {
          await reorderActivities(
            tripId,
            expectedActivityIds
              ? { date, activityIds, expectedActivityIds }
              : { date, activityIds },
            owner,
          );
          await confirmed(owner, () => applyOrder(queryClient, owner, tripId, activityIds));
          return { kind: 'reordered' };
        } catch (error) {
          const conflict = isHttp(error, 409) && error.code === 'itinerary_changed';
          if (conflict || isUncertainOutcome(error)) {
            const read = await reconcile(owner);
            if (read.gone) return { kind: 'unavailable' };
            const refreshed = read.items !== undefined;
            if (conflict) return { kind: 'conflict', refreshed };
            const applied = read.items && isOrderedAs(read.items, date, activityIds);
            return { kind: 'uncertain', refreshed, applied };
          }
          return refused(owner, error);
        }
      }),
    [confirmed, queryClient, reconcile, refused, run, tripId],
  );

  /**
   * Applies a suggested order, only through the route that compares the snapshot. It is the same
   * target as a manual reorder, so only one of the two is ever on its way.
   */
  const applySuggestion = useCallback(
    (input: ApplyInput) =>
      run<ApplyOrderOutcome>('order', async (owner) => {
        try {
          const outcome = await applyDayOrder(tripId, input, owner);
          if (outcome === 'APPLIED') {
            await confirmed(owner, () => applyOrder(queryClient, owner, tripId, input.activityIds));
            return { kind: 'applied' };
          }
          const read = await reconcile(owner);
          return read.gone ? { kind: 'unavailable' } : { kind: 'inPlace' };
        } catch (error) {
          const conflict = isHttp(error, 409) && error.code === 'itinerary_changed';
          const rejected = isHttp(error, 400);
          if (conflict || rejected || isUncertainOutcome(error)) {
            const read = await reconcile(owner);
            if (read.gone) return { kind: 'unavailable' };
            const refreshed = read.items !== undefined;
            if (conflict) return { kind: 'conflict', refreshed };
            if (rejected) return { kind: 'rejected', refreshed };
            const applied = read.items && isOrderedAs(read.items, input.date, input.activityIds);
            return { kind: 'uncertain', refreshed, applied };
          }
          return refused(owner, error);
        }
      }),
    [confirmed, queryClient, reconcile, refused, run, tripId],
  );

  /**
   * Adds the chosen suggestions with the same token, ids and key every time it is called for one
   * confirmation. Nothing is created here before the server says so, and nothing is sent again by
   * itself. One at a time per trip (target "suggestions").
   */
  const addSuggestions = useCallback(
    (input: ApplicationInput) =>
      run<AddSuggestionsOutcome>('suggestions', async (owner) => {
        try {
          const done = await applySuggestions(tripId, input, owner);
          // Reads that started before the write are dropped; then the itinerary is read again.
          await confirmed(owner, () => undefined);
          return { kind: 'added', count: done.activities.length };
        } catch (error) {
          if (error instanceof ApiError) {
            const reason = staleReason(error);
            const already = isAlreadyApplied(error);
            if (reason || already) {
              const read = await reconcile(owner);
              if (read.gone) return { kind: 'unavailable' };
              const refreshed = read.items !== undefined;
              return already
                ? { kind: 'alreadyApplied', refreshed }
                : { kind: 'stale', reason: reason as StaleReason, refreshed };
            }
            if (isLimitReached(error)) return { kind: 'limit' };
          }
          if (isUncertainOutcome(error)) {
            const read = await reconcile(owner);
            if (read.gone) return { kind: 'unavailable' };
            return { kind: 'uncertain', refreshed: read.items !== undefined };
          }
          return refused(owner, error);
        }
      }),
    [confirmed, reconcile, refused, run, tripId],
  );

  /** The ids of the activities (and "new", "order") with a write in flight. */
  const busy = useMemo(() => new Set(running), [running]);

  return { create, update, remove, reorder, applySuggestion, addSuggestions, readAgain, busy };
}
