import { useMutationState, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import { ApiError } from '@/api/client';
import { isUncertainOutcome } from '@/api/describeError';
import {
  cancelCreation,
  changeFinanceSettings,
  createExpense,
  createSettlement,
  deleteExpense,
  deleteSettlement,
  getExpenses,
  getFinance,
  getSettlements,
  updateExpense,
  type CreateExpenseInput,
  type CreateSettlementInput,
  type ExpenseDto,
  type ExpenseInput,
  type SettingsValues,
} from '@/api/finance';
import { useAuth } from '@/features/auth/AuthProvider';
import { markBookingsStale } from '@/features/bookings/bookingCache';
import { dropUnavailableTrip } from '@/features/trips/tripCache';

import { sameExpense } from './draft';
import {
  financeKeys,
  readPending,
  refreshFinance,
  writePending,
  type PendingCreation,
  type PendingKind,
} from './financeCache';
import { markerStorage } from './markerStorage';
import type { Marker, MarkerScope } from './markerTypes';
import { hasCode, isExpenseGone, isHttp, isPaymentGone, isRefusal, isTripGone } from './messages';

/** Nothing was done, nothing to report, or the trip is not there any more. */
type Common = { kind: 'failed'; error: unknown } | { kind: 'ignored' } | { kind: 'unavailable' };

export type CreateOutcome =
  /** `changedSince`: a replay found the expense as somebody has changed it meanwhile. */
  | { kind: 'created'; changedSince: boolean }
  /** It had been created and then deleted: it is not created again. */
  | { kind: 'gone' }
  /**
   * No usable answer: it may or may not exist. Sending the same again settles it. `full`: it was
   * refused and could not be cancelled, because the limit of cancellations is reached.
   */
  | { kind: 'unknown'; full?: boolean }
  /** Another submission is still unsettled: this one was not sent. */
  | { kind: 'blocked' }
  | Common;

export type CheckOutcome =
  | { kind: 'recorded' }
  | { kind: 'deleted' }
  /** Not recorded, and now it never will be. */
  | { kind: 'cancelled' }
  | { kind: 'full' }
  | { kind: 'unknown' }
  | Common;

export type UpdateOutcome =
  | { kind: 'saved' }
  /** Somebody else changed it first. `latest` is theirs; undefined if it could not be read. */
  | { kind: 'conflict'; latest?: ExpenseDto }
  | { kind: 'gone' }
  /** Read back after no clear answer: the change is not there. */
  | { kind: 'notSaved'; latest: ExpenseDto }
  | { kind: 'unknown' }
  | Common;

export type DeleteOutcome =
  { kind: 'deleted' } | { kind: 'present' } | { kind: 'unknown' } | Common;

export type SettingsOutcome =
  | { kind: 'saved' }
  /** The server no longer has what the person was looking at: nothing was changed. */
  | { kind: 'stale' }
  | { kind: 'notSaved' }
  | { kind: 'unknown' }
  | Common;

/**
 * The money writes of a trip. No optimistic updates and no automatic retries: the cache changes only
 * by reading the server again. One write per target at a time, tracked in the mutation cache so a
 * rebuilt screen cannot send a second one. Every write carries the account it was started for; an
 * answer for another one is `ignored`.
 */
export function useFinanceWrites(tripId: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const currentUser = useRef(userId);
  useEffect(() => {
    currentUser.current = userId;
  }, [userId]);

  const running = useMutationState({
    filters: { mutationKey: financeKeys.writes(userId, tripId), status: 'pending' },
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
      // The press may come from a dialog opened before the account changed.
      if (currentUser.current !== owner) return { kind: 'ignored' };
      const mutationKey = [...financeKeys.writes(owner, tripId), target];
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
      if (currentUser.current !== owner || !mutations.getAll().includes(mutation as never)) {
        return { kind: 'ignored' };
      }
      return outcome;
    },
    [queryClient, tripId, userId],
  );

  const gone = (owner: string): Common => {
    // Takes the unsettled submissions with it.
    dropUnavailableTrip(queryClient, owner, tripId);
    // Whoever is showing the money asks, and is told the same.
    void queryClient.invalidateQueries({ queryKey: financeKeys.trip(owner, tripId) });
    return { kind: 'unavailable' };
  };
  const refresh = (owner: string) => void refreshFinance(queryClient, owner, tripId);
  const rereadMarkers = (owner: string, kind: PendingKind) =>
    void queryClient.invalidateQueries({ queryKey: financeKeys.markers(owner, tripId, kind) });
  /** A settled operation leaves what the screens know at once, not only after the next read. */
  const forgetMarker = async (scope: MarkerScope, clientKey: string) => {
    await markerStorage.remove(scope, clientKey).catch(() => undefined);
    queryClient.setQueryData<Marker[]>(
      financeKeys.markers(scope.userId, tripId, scope.kind),
      (markers) => markers?.filter((marker) => marker.clientKey !== clientKey),
    );
    rereadMarkers(scope.userId, scope.kind);
  };

  /**
   * Sends exactly `input`, which is what is remembered until the outcome is known: in memory as sent,
   * and on the device as a marker written first. `post` answers whether the stored record has been
   * changed since it was created.
   *
   * Only these end it: success, "recorded and deleted", "cancelled", and, for a first send alone, a
   * refusal by the application. A refused RESEND says nothing about the original, which may still
   * arrive, so it is cancelled before it is given up.
   */
  const createVia = <K extends PendingKind>(
    kind: K,
    target: string,
    input: PendingCreation<K>['input'],
    post: (owner: string) => Promise<boolean>,
  ) =>
    run<CreateOutcome>(target, async (owner) => {
      const scope: MarkerScope = { userId: owner, tripId, kind };
      const { clientKey } = input;
      const read = () => readPending(queryClient, owner, tripId, kind);
      const unsettled = read();
      if (unsettled && unsettled.input.clientKey !== clientKey) return { kind: 'blocked' };
      const resend = unsettled?.state === 'unknown';
      let stored = true;
      const keep = (state: PendingCreation['state'] | null) =>
        writePending(queryClient, owner, tripId, state && { input, state, stored }, kind);
      /** The outcome is known: nothing is left to remember. */
      const settle = async () => {
        await forgetMarker(scope, clientKey);
        keep(null);
      };
      keep('sending');
      if (!resend) {
        // Another one of this kind, left by a reload or another tab, is resolved first.
        const others = await markerStorage.list(scope).catch(() => []);
        if (others.some((marker) => marker.clientKey !== clientKey)) {
          keep(null);
          rereadMarkers(owner, kind);
          return { kind: 'blocked' };
        }
      }
      stored = await markerStorage.add(scope, { clientKey, createdAt: Date.now() }).then(
        () => true,
        () => false,
      );
      if (currentUser.current !== owner) {
        // Not sent. A first send leaves nothing behind; an earlier one stays unresolved.
        if (!resend) await markerStorage.remove(scope, clientKey).catch(() => undefined);
        return { kind: 'ignored' };
      }
      keep('sending');
      try {
        const changedSince = await post(owner);
        // Proof, whoever is signed in by now.
        await settle();
        refresh(owner);
        return { kind: 'created', changedSince };
      } catch (error) {
        if (isExpenseGone(error) || isPaymentGone(error)) {
          await settle();
          refresh(owner);
          return { kind: 'gone' };
        }
        if (hasCode(error, 'creation_cancelled')) {
          await settle();
          refresh(owner);
          return { kind: 'failed', error };
        }
        // The account went meanwhile: its marker stays for when it is back.
        if (currentUser.current !== owner) return { kind: 'ignored' };
        // No access says nothing about what was sent: it stays, to be settled after rejoining.
        if (isTripGone(error)) {
          keep('unknown');
          return gone(owner);
        }
        let full = false;
        if (isRefusal(error)) {
          if (!resend) {
            await settle();
            refresh(owner);
            return { kind: 'failed', error };
          }
          try {
            const outcome = await cancelCreation(tripId, kind, clientKey, owner);
            await settle();
            refresh(owner);
            if (outcome === 'RECORDED') return { kind: 'created', changedSince: false };
            if (outcome === 'DELETED') return { kind: 'gone' };
            return { kind: 'failed', error };
          } catch (cancelError) {
            if (currentUser.current !== owner) return { kind: 'ignored' };
            if (isTripGone(cancelError)) {
              keep('unknown');
              return gone(owner);
            }
            full = hasCode(cancelError, 'cancellation_limit_reached');
          }
        }
        // Signed out meanwhile: nothing is brought back into the new session's memory.
        if (read() === null) return { kind: 'ignored' };
        keep('unknown');
        refresh(owner);
        return full ? { kind: 'unknown', full } : { kind: 'unknown' };
      }
    });

  /** Settles a creation known only by its marker. Nothing calls this by itself. */
  const check = (kind: PendingKind, clientKey: string) =>
    run<CheckOutcome>(`check-${kind}`, async (owner) => {
      try {
        const outcome = await cancelCreation(tripId, kind, clientKey, owner);
        await forgetMarker({ userId: owner, tripId, kind }, clientKey);
        if (readPending(queryClient, owner, tripId, kind)?.input.clientKey === clientKey) {
          writePending(queryClient, owner, tripId, null, kind);
        }
        refresh(owner);
        if (outcome === 'RECORDED') return { kind: 'recorded' };
        return { kind: outcome === 'DELETED' ? 'deleted' : 'cancelled' };
      } catch (error) {
        if (isTripGone(error)) return gone(owner);
        if (hasCode(error, 'cancellation_limit_reached')) return { kind: 'full' };
        if (isRefusal(error)) return { kind: 'failed', error };
        return { kind: 'unknown' };
      }
    });

  const send = (input: CreateExpenseInput) => staleBookings(createNow(input));
  const createNow = (input: CreateExpenseInput) =>
    createVia('expense', 'new', input, async (owner) => {
      const saved = await createExpense(tripId, input, owner);
      // A creation is version 0; only a later edit raises it, so a replay says by this alone.
      // (Comparing text would call the server's own tidying of it a change.)
      return saved.version > 0;
    });

  /** Records a payment. Nothing is paid by this; there is no editing, so nothing changes since. */
  const pay = (input: CreateSettlementInput) =>
    createVia('settlement', 'new-payment', input, async (owner) => {
      await createSettlement(tripId, input, owner);
      return false;
    });

  const removePayment = (settlementId: string) =>
    run<DeleteOutcome>(settlementId, async (owner) => {
      try {
        await deleteSettlement(tripId, settlementId, owner);
        refresh(owner);
        return { kind: 'deleted' };
      } catch (error) {
        if (isPaymentGone(error)) {
          refresh(owner);
          return { kind: 'deleted' };
        }
        if (isTripGone(error)) return gone(owner);
        if (!isUncertainOutcome(error)) {
          refresh(owner);
          return { kind: 'failed', error };
        }
        try {
          // No clear answer: only a read tells, and nothing is sent again by itself.
          await queryClient.cancelQueries({ queryKey: financeKeys.trip(owner, tripId) });
          const payments = await getSettlements(tripId, undefined, owner);
          refresh(owner);
          return { kind: payments.some((p) => p.id === settlementId) ? 'present' : 'deleted' };
        } catch (readError) {
          if (isTripGone(readError)) return gone(owner);
          refresh(owner);
          return { kind: 'unknown' };
        }
      }
    });

  /** One read of the expense as it is now: undefined when it is not there. Throws when unread. */
  async function readOne(owner: string, expenseId: string): Promise<ExpenseDto | undefined> {
    await queryClient.cancelQueries({ queryKey: financeKeys.trip(owner, tripId) });
    const expenses = await getExpenses(tripId, undefined, owner);
    return expenses.find((e) => e.id === expenseId);
  }

  const updateExpenseNow = (expenseId: string, input: ExpenseInput & { version: number }) =>
    run<UpdateOutcome>(expenseId, async (owner) => {
      try {
        await updateExpense(tripId, expenseId, input, owner);
        refresh(owner);
        return { kind: 'saved' };
      } catch (error) {
        if (isExpenseGone(error)) {
          refresh(owner);
          return { kind: 'gone' };
        }
        if (isTripGone(error)) return gone(owner);
        const conflict = isHttp(error, 409) && error.code === 'expense_changed';
        if (!conflict && !isUncertainOutcome(error)) {
          refresh(owner);
          return { kind: 'failed', error };
        }
        try {
          const latest = await readOne(owner, expenseId);
          refresh(owner);
          if (!latest) return { kind: 'gone' };
          if (conflict) return { kind: 'conflict', latest };
          if (latest.version === input.version) return { kind: 'notSaved', latest };
          return sameExpense(latest, input) ? { kind: 'saved' } : { kind: 'conflict', latest };
        } catch (readError) {
          if (isTripGone(readError)) return gone(owner);
          refresh(owner);
          return conflict ? { kind: 'conflict' } : { kind: 'unknown' };
        }
      }
    });

  const removeExpenseNow = (expenseId: string) =>
    run<DeleteOutcome>(expenseId, async (owner) => {
      try {
        await deleteExpense(tripId, expenseId, owner);
        refresh(owner);
        return { kind: 'deleted' };
      } catch (error) {
        if (isExpenseGone(error)) {
          refresh(owner);
          return { kind: 'deleted' };
        }
        if (isTripGone(error)) return gone(owner);
        if (!isUncertainOutcome(error)) {
          refresh(owner);
          return { kind: 'failed', error };
        }
        try {
          const still = await readOne(owner, expenseId);
          refresh(owner);
          return { kind: still ? 'present' : 'deleted' };
        } catch (readError) {
          if (isTripGone(readError)) return gone(owner);
          refresh(owner);
          return { kind: 'unknown' };
        }
      }
    });

  /**
   * Currency and budget are replaced together, only if the server still has what was on screen
   * (`seen`) or already has what is wanted.
   */
  const settings = (wanted: SettingsValues, seen: SettingsValues) =>
    run<SettingsOutcome>('settings', async (owner) => {
      try {
        await changeFinanceSettings(tripId, { ...wanted, expected: seen }, owner);
        refresh(owner);
        return { kind: 'saved' };
      } catch (error) {
        if (isTripGone(error)) return gone(owner);
        if (hasCode(error, 'settings_changed')) {
          refresh(owner);
          return { kind: 'stale' };
        }
        if (!isUncertainOutcome(error)) {
          refresh(owner);
          return { kind: 'failed', error };
        }
        try {
          await queryClient.cancelQueries({ queryKey: financeKeys.trip(owner, tripId) });
          const now = await getFinance(tripId, undefined, owner);
          refresh(owner);
          const applied =
            now.currency === wanted.currency && now.budgetMinor === wanted.budgetMinor;
          return { kind: applied ? 'saved' : 'notSaved' };
        } catch (readError) {
          if (isTripGone(readError)) return gone(owner);
          refresh(owner);
          return { kind: 'unknown' };
        }
      }
    });

  /** What a booking shows of its expense (the title, or that it was deleted) is old after these. */
  const staleBookings = async <T>(work: Promise<T>): Promise<T> => {
    const owner = userId;
    try {
      return await work;
    } finally {
      markBookingsStale(queryClient, owner, tripId);
    }
  };
  const update = (expenseId: string, input: ExpenseInput & { version: number }) =>
    staleBookings(updateExpenseNow(expenseId, input));
  const remove = (expenseId: string) => staleBookings(removeExpenseNow(expenseId));

  return { create: send, update, remove, settings, pay, removePayment, check, running };
}
