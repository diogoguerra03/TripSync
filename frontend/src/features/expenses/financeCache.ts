import type { QueryClient } from '@tanstack/react-query';

import type { CreateExpenseInput } from '@/api/finance';

/**
 * Money data lives only in memory, per account and trip. It goes with the session (the whole client
 * is cleared on sign-out and account change) and with the trip.
 */
export const financeKeys = {
  /** The summary and the expense list together (see `useFinance`). */
  trip: (userId: string | null, tripId: string) => ['finance', userId, tripId] as const,
  /** A creation whose outcome is not known yet. */
  pending: (userId: string | null, tripId: string) => ['finance-pending', userId, tripId] as const,
  prepare: (userId: string | null, tripId: string) => ['finance-prepare', userId, tripId] as const,
  /** Writes in the mutation cache: what is running survives a screen being rebuilt. */
  writes: (userId: string | null, tripId: string) => ['finance-write', userId, tripId] as const,
};

/**
 * What was sent and may or may not have been carried out. The key and the body stay exactly as sent:
 * sending the same again is how the outcome is learnt. It is not written to disk, so a reload or a
 * closed app forgets it.
 */
export type PendingCreation = {
  input: CreateExpenseInput;
  /** `sending`: the request is still on its way. */
  state: 'sending' | 'unknown';
};

export function readPending(
  client: QueryClient,
  owner: string,
  tripId: string,
): PendingCreation | null {
  return client.getQueryData<PendingCreation>(financeKeys.pending(owner, tripId)) ?? null;
}

export function writePending(
  client: QueryClient,
  owner: string,
  tripId: string,
  pending: PendingCreation | null,
): void {
  const queryKey = financeKeys.pending(owner, tripId);
  if (pending === null) {
    // Set to null rather than removed, so that whoever is watching sees it go.
    if (client.getQueryData(queryKey) !== undefined) client.setQueryData(queryKey, null);
    return;
  }
  // Kept for as long as the session: nothing else could settle it.
  client.setQueryDefaults(['finance-pending'], { gcTime: Infinity });
  client.setQueryData(queryKey, pending);
}

/**
 * After anything that changes money or who is part of it: reads on their way may predate the
 * change, so they are cancelled, and what is cached is read again.
 */
export async function refreshFinance(
  client: QueryClient,
  owner: string | null,
  tripId: string,
): Promise<void> {
  const queryKey = financeKeys.trip(owner, tripId);
  await client.cancelQueries({ queryKey });
  await client.invalidateQueries({ queryKey });
}

/** The trip is gone for this account (deleted, left, access lost) or was joined again. */
export function dropFinance(client: QueryClient, owner: string | null, tripId: string): void {
  client.removeQueries({ queryKey: financeKeys.trip(owner, tripId), type: 'inactive' });
  client.removeQueries({ queryKey: financeKeys.prepare(owner, tripId), type: 'inactive' });
  client.removeQueries({ queryKey: financeKeys.pending(owner, tripId) });
}
