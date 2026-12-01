import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { isTripUnavailable } from '@/api/describeError';
import {
  getExpenses,
  getFinance,
  getSettlements,
  type ExpenseDto,
  type FinanceSummaryDto,
  type SettlementDto,
} from '@/api/finance';
import { useAuth } from '@/features/auth/AuthProvider';
import { dropUnavailableTrip } from '@/features/trips/tripCache';

import { financeKeys } from './financeCache';

export type Finance = {
  summary: FinanceSummaryDto;
  expenses: ExpenseDto[];
  settlements: SettlementDto[];
  /** False when something changed between the reads: they are not of one state. */
  settled: boolean;
};

/**
 * Whether a summary and the two lists can be of the same state: the same currency, counts, total and
 * category totals, and everybody's paid, share, sent and received equal to what the lists add up to. It checks; it
 * never replaces the server's figures with its own.
 */
export function reconciles(
  summary: FinanceSummaryDto,
  expenses: readonly ExpenseDto[],
  settlements: readonly SettlementDto[],
): boolean {
  const paid = new Map<string, number>();
  const share = new Map<string, number>();
  let total = 0;
  for (const expense of expenses) {
    if (expense.currency !== summary.currency) return false;
    total += expense.amountMinor;
    const payer = expense.payerParticipantId;
    paid.set(payer, (paid.get(payer) ?? 0) + expense.amountMinor);
    for (const s of expense.shares) {
      share.set(s.participantId, (share.get(s.participantId) ?? 0) + s.amountMinor);
    }
  }
  if (total !== summary.totalSpentMinor || expenses.length !== summary.expenseCount) return false;
  const byCategory = new Map<string, number>();
  for (const { category, amountMinor } of expenses) {
    byCategory.set(category, (byCategory.get(category) ?? 0) + amountMinor);
  }
  // Each category once, with the total of its expenses.
  if (new Set(summary.categories.map((c) => c.category)).size !== byCategory.size) return false;
  if (summary.categories.length !== byCategory.size) return false;
  if (summary.categories.some((c) => byCategory.get(c.category) !== c.amountMinor)) return false;
  if (settlements.length !== summary.settlementCount) return false;
  const sent = new Map<string, number>();
  const received = new Map<string, number>();
  for (const payment of settlements) {
    if (payment.currency !== summary.currency) return false;
    const { fromParticipantId: from, toParticipantId: to, amountMinor } = payment;
    sent.set(from, (sent.get(from) ?? 0) + amountMinor);
    received.set(to, (received.get(to) ?? 0) + amountMinor);
  }
  const known = new Set<string>();
  for (const person of summary.participants) {
    const id = person.participantId;
    if (id !== null) known.add(id);
    if (
      person.paidMinor !== (id === null ? 0 : (paid.get(id) ?? 0)) ||
      person.shareMinor !== (id === null ? 0 : (share.get(id) ?? 0)) ||
      person.sentMinor !== (id === null ? 0 : (sent.get(id) ?? 0)) ||
      person.receivedMinor !== (id === null ? 0 : (received.get(id) ?? 0))
    ) {
      return false;
    }
  }
  return [paid, share, sent, received].every((map) => [...map.keys()].every((id) => known.has(id)));
}

/**
 * The summary and the two lists, as one cache entry, so a screen never shows one from now beside
 * another from before. They are three server reads: if a change lands between them, they are read
 * once more.
 */
export async function fetchFinance(
  client: QueryClient,
  owner: string,
  tripId: string,
  signal?: AbortSignal,
): Promise<Finance> {
  const read = async () => {
    const [summary, expenses, settlements] = await Promise.all([
      getFinance(tripId, signal, owner),
      getExpenses(tripId, signal, owner),
      getSettlements(tripId, signal, owner),
    ]);
    const settled = reconciles(summary, expenses, settlements);
    return { summary, expenses, settlements, settled };
  };
  try {
    const first = await read();
    return first.settled ? first : await read();
  } catch (error) {
    if (isTripUnavailable(error)) dropUnavailableTrip(client, owner, tripId);
    throw error;
  }
}

export type FinanceResult = {
  /** Possibly out of date (see `refreshFailed`). */
  data: Finance | undefined;
  unavailable: boolean;
  /** Nothing to show and the read failed. */
  failed: boolean;
  isRefreshing: boolean;
  refreshFailed: boolean;
  /** A read completed after this hook mounted. */
  verified: boolean;
  refetch: () => void;
};

export function useFinance(tripId: string, { enabled = true } = {}): FinanceResult {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  const queryKey = financeKeys.trip(userId, tripId);
  const [answersAtOpen] = useState(() => queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchFinance(queryClient, userId as string, tripId, signal),
    enabled: enabled && userId !== null,
    refetchOnMount: 'always',
  });
  const { data, dataUpdatedAt, error, isFetching, isError, refetch } = query;
  const answers = dataUpdatedAt ? (queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0) : 0;
  const unavailable = isError && isTripUnavailable(error);
  const shown = unavailable ? undefined : data;
  return {
    data: shown,
    unavailable,
    failed: isError && !data && !unavailable,
    isRefreshing: Boolean(shown) && isFetching,
    refreshFailed: Boolean(shown) && isError && !isFetching,
    verified: Boolean(shown) && answers > answersAtOpen,
    refetch: () => void refetch(),
  };
}
