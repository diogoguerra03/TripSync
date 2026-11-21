import { QueryClient } from '@tanstack/react-query';

import { ApiError } from './client';

const MAX_QUERY_RETRIES = 2;

/**
 * Queries are retried (twice at most) only when the request may simply not have arrived: no
 * connection or a timeout. A 4xx is the server's answer and an expired session needs a new
 * sign-in, so neither is retried.
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= MAX_QUERY_RETRIES) return false;
  return error instanceof ApiError && (error.kind === 'network' || error.kind === 'timeout');
}

/** One client per app (see `QueryProvider`). Mutations are never retried. */
export function createQueryClient(overrides: { retryDelay?: number } = {}): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetryQuery,
        ...(overrides.retryDelay !== undefined ? { retryDelay: overrides.retryDelay } : {}),
        staleTime: 30_000,
      },
      mutations: { retry: 0 },
    },
  });
}

/**
 * Forgets everything the client holds: cancels running queries and empties both caches.
 *
 * `QueryClient.clear()` alone leaves timers behind. Each mutation keeps its 5 minute
 * garbage-collection timer, and a query that is removed while a screen still observes it gets a
 * new one as soon as that screen switches to another key (the signed-in user changed). Those
 * timers would keep the removed entries, and with them the previous user's data, in memory for
 * five more minutes (and keep Jest from exiting). Removed entries are given no timer at all, so
 * they are freed as soon as nothing references them.
 */
export function clearQueryClient(client: QueryClient): void {
  void client.cancelQueries();
  client
    .getQueryCache()
    .getAll()
    .forEach((query) => query.setOptions({ gcTime: Infinity }));
  client
    .getMutationCache()
    .getAll()
    .forEach((mutation) => mutation.destroy());
  client.clear();
}
