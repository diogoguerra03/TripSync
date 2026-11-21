import { useState } from 'react';

import { useAuth } from '@/features/auth/AuthProvider';

/**
 * Identifies whose session the feedback on screen belongs to. It changes when the signed-in user
 * changes and when the user signs out, and stays the same while the status is only `loading` or
 * `unavailable` (the same stored session, not a reason to forget anything; compare CacheIsolation
 * in api/QueryProvider).
 *
 * The key is settled during render, so a child that renders for the new user already sees the new
 * key, and anything shown for the previous user can be dropped before it is.
 */
export function useSessionKey(): string {
  const { status, user } = useAuth();
  const userId = user?.id ?? null;
  const next = status === 'signedOut' ? 'signed-out' : userId;
  const [key, setKey] = useState<string>(next ?? 'unknown');
  if (next !== null && next !== key) setKey(next);
  return next ?? key;
}
