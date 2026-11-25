import { useQuery } from '@tanstack/react-query';

import { getMe } from '@/api/me';
import { useAuth } from '@/features/auth/AuthProvider';

/**
 * Query keys of the signed-in user's own profile (GET /me). Like `tripKeys` they start with the
 * user's id, so one account can never read another's entry, and everything is dropped when the user
 * changes (see `CacheIsolation` in `QueryProvider`).
 */
export const meKeys = {
  current: (userId: string | null) => ['me', userId] as const,
};

/**
 * THE representation of the signed-in user (GET /me): every screen and feature reads it from here,
 * so there is one request and one cache entry per user. Not requested while nobody is signed in.
 * A failed request is a query error, never an empty user: callers decide how to fail.
 */
export function useCurrentUser() {
  const userId = useAuth().user?.id ?? null;
  return useQuery({
    queryKey: meKeys.current(userId),
    queryFn: ({ signal }) => getMe(signal, userId ?? undefined),
    enabled: userId !== null,
  });
}
