import type { QueryClient } from '@tanstack/react-query';

import type { CreateExpenseInput, CreateSettlementInput } from '@/api/finance';

/**
 * Money data lives only in memory, per account and trip. It goes with the session (the whole client
 * is cleared on sign-out and account change) and with the trip.
 */
export const financeKeys = {
  /** The summary, the expenses and the payments together (see `useFinance`). */
  trip: (userId: string | null, tripId: string) => ['finance', userId, tripId] as const,
  /** A creation whose outcome is not known yet: one for an expense, one for a payment. */
  pending: (userId: string | null, tripId: string, kind: PendingKind = 'expense') =>
    ['finance-pending', userId, tripId, kind] as const,
  /** The device's markers of unresolved creations, as last read (see `useMarkers`). */
  markers: (userId: string | null, tripId: string, kind: PendingKind) =>
    ['finance-markers', userId, tripId, kind] as const,
  prepare: (userId: string | null, tripId: string) => ['finance-prepare', userId, tripId] as const,
  /** Writes in the mutation cache: what is running survives a screen being rebuilt. */
  writes: (userId: string | null, tripId: string) => ['finance-write', userId, tripId] as const,
};

/**
 * What was sent and may or may not have been carried out. The key and the body stay exactly as sent:
 * sending the same again is one way to learn the outcome. The body is never written to disk; a reload
 * or a closed app keeps only the marker (see `markerStorage`).
 */
export type PendingCreation<K extends PendingKind = 'expense'> = {
  input: PendingInputs[K];
  /** `sending`: the request is still on its way. */
  state: 'sending' | 'unknown';
  /** False: the device could not keep a marker, so a reload forgets this altogether. */
  stored?: boolean;
};

type PendingInputs = { expense: CreateExpenseInput; settlement: CreateSettlementInput };
/** Each kind has its own entry, so that neither can replace the other. */
export type PendingKind = keyof PendingInputs;

export function readPending<K extends PendingKind = 'expense'>(
  client: QueryClient,
  owner: string,
  tripId: string,
  kind?: K,
): PendingCreation<K> | null {
  return client.getQueryData<PendingCreation<K>>(financeKeys.pending(owner, tripId, kind)) ?? null;
}

export function writePending<K extends PendingKind = 'expense'>(
  client: QueryClient,
  owner: string,
  tripId: string,
  pending: PendingCreation<K> | null,
  kind?: K,
): void {
  const queryKey = financeKeys.pending(owner, tripId, kind);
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
  // Unsettled creations stay: losing access to a trip says nothing about what was sent.
}
