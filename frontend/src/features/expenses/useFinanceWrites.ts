import { useMutationState, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import { ApiError } from '@/api/client';
import { isUncertainOutcome } from '@/api/describeError';
import {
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
} from '@/api/finance';
import { useAuth } from '@/features/auth/AuthProvider';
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
import type { Currency } from './money';
import { isExpenseGone, isHttp, isPaymentGone, isTripGone } from './messages';

/** Nothing was done, nothing to report, or the trip is not there any more. */
type Common = { kind: 'failed'; error: unknown } | { kind: 'ignored' } | { kind: 'unavailable' };

export type CreateOutcome =
  /** `changedSince`: a replay found the expense as somebody has changed it meanwhile. */
  | { kind: 'created'; changedSince: boolean }
  /** It had been created and then deleted: it is not created again. */
  | { kind: 'gone' }
  /** No usable answer: it may or may not exist. Sending the same again settles it. */
  | { kind: 'unknown' }
  /** Another submission is still unsettled: this one was not sent. */
  | { kind: 'blocked' }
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
  /** The server no longer has what the person was looking at: nothing was sent. */
  | { kind: 'stale' }
  | { kind: 'notSaved' }
  | { kind: 'unknown' }
  | Common;

type Settings = { currency: Currency; budgetMinor: number | null };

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

  /**
   * Sends exactly `input`, which is what is remembered until the server has answered clearly.
   * `post` answers whether the stored record has been changed since it was created.
   */
  const createVia = <K extends PendingKind>(
    kind: K,
    target: string,
    input: PendingCreation<K>['input'],
    post: (owner: string) => Promise<boolean>,
  ) =>
    run<CreateOutcome>(target, async (owner) => {
      const read = () => readPending(queryClient, owner, tripId, kind);
      const keep = (state: PendingCreation['state'] | null) =>
        writePending(queryClient, owner, tripId, state && { input, state }, kind);
      const unsettled = read();
      if (unsettled && unsettled.input.clientKey !== input.clientKey) return { kind: 'blocked' };
      keep('sending');
      try {
        const changedSince = await post(owner);
        // Answers for an account that has gone create nothing: its entry went with it.
        keep(null);
        refresh(owner);
        return { kind: 'created', changedSince };
      } catch (error) {
        if (currentUser.current !== owner) return { kind: 'ignored' };
        if (isExpenseGone(error) || isPaymentGone(error)) {
          keep(null);
          refresh(owner);
          return { kind: 'gone' };
        }
        if (isTripGone(error)) return gone(owner);
        if (isUncertainOutcome(error)) {
          // Gone meanwhile (signed out, or the trip was dropped): nothing is brought back.
          if (read() === null) return { kind: 'ignored' };
          keep('unknown');
          refresh(owner);
          return { kind: 'unknown' };
        }
        // A clear refusal: the server looked for the key first, so it was not created.
        keep(null);
        refresh(owner);
        return { kind: 'failed', error };
      }
    });

  const send = (input: CreateExpenseInput) =>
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

  const update = (expenseId: string, input: ExpenseInput & { version: number }) =>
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

  const remove = (expenseId: string) =>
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
   * The server replaces currency and budget together and has no version to compare, so they are read
   * first: if they are not what was on screen, nothing is sent. A change landing between that read
   * and the write is still overwritten (the last write wins).
   */
  const settings = (wanted: Settings, seen: Settings) =>
    run<SettingsOutcome>('settings', async (owner) => {
      try {
        await queryClient.cancelQueries({ queryKey: financeKeys.trip(owner, tripId) });
        const now = await getFinance(tripId, undefined, owner);
        if (currentUser.current !== owner) return { kind: 'ignored' };
        if (now.currency !== seen.currency || now.budgetMinor !== seen.budgetMinor) {
          refresh(owner);
          return { kind: 'stale' };
        }
      } catch (error) {
        if (isTripGone(error)) return gone(owner);
        refresh(owner);
        return { kind: 'failed', error };
      }
      try {
        await changeFinanceSettings(tripId, wanted, owner);
        refresh(owner);
        return { kind: 'saved' };
      } catch (error) {
        if (isTripGone(error)) return gone(owner);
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

  return { create: send, update, remove, settings, pay, removePayment, running };
}
