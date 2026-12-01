/**
 * The server's rules for writes, for screen tests: replay by client key, cancellation, similar
 * payments and the settings precondition. Backend tests are the authority on these; this keeps the
 * stand-in from allowing what the server would refuse.
 */
import { ApiError } from '@/api/client';
import type { SettingsValues } from '@/api/finance';

export const refusal = (status: number, code?: string) =>
  new ApiError('http', status, 'x', { code });

type Kind = 'expense' | 'settlement';
type Entry = { id: string; body: string };

export function creationLedger() {
  const recorded = new Map<string, Entry>();
  const cancelled = new Set<string>();
  const deleted = new Set<string>();
  const gone = { expense: 'expense_not_found', settlement: 'settlement_not_found' };

  return {
    /** What POST does: a replay answers what exists, a cancelled key records nothing. */
    create<T extends { id: string }>(
      kind: Kind,
      input: { clientKey: string; confirmedSimilarIds?: string[] },
      existing: (id: string) => T | undefined,
      make: () => T,
    ): T {
      const { clientKey, confirmedSimilarIds: _confirmed, ...rest } = input;
      const key = `${kind}:${clientKey}`;
      const body = JSON.stringify(rest);
      const known = recorded.get(key);
      if (known) {
        if (known.body !== body) throw refusal(409, 'duplicate_key_mismatch');
        const found = existing(known.id);
        if (!found || deleted.has(known.id)) throw refusal(404, gone[kind]);
        return found;
      }
      if (cancelled.has(key)) throw refusal(409, 'creation_cancelled');
      const made = make();
      recorded.set(key, { id: made.id, body });
      return made;
    },

    /** What POST .../cancellations does. */
    cancel(kind: Kind, clientKey: string, exists: (id: string) => boolean) {
      const key = `${kind}:${clientKey}`;
      const known = recorded.get(key);
      if (known) return exists(known.id) ? ('RECORDED' as const) : ('DELETED' as const);
      cancelled.add(key);
      return 'CANCELLED' as const;
    },

    remove(id: string) {
      deleted.add(id);
    },
  };
}

/** What PUT /finance/settings checks before it writes. */
export function checkExpected(stored: SettingsValues, wanted: SettingsValues & Expected) {
  const same = (other: SettingsValues) =>
    other.currency === stored.currency && other.budgetMinor === stored.budgetMinor;
  if (!same(wanted) && !same(wanted.expected)) throw refusal(409, 'settings_changed');
}

type Expected = { expected: SettingsValues };
