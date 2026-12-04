import type { QueryClient } from '@tanstack/react-query';

import { newRetryState, type RetryState } from './connection';

const states = new WeakMap<QueryClient, Map<string, RetryState>>();

/** The retry state of one account, which outlives pages and connections. */
export function retryStateOf(client: QueryClient, userId: string): RetryState {
  const byUser = states.get(client) ?? new Map<string, RetryState>();
  states.set(client, byUser);
  const found = byUser.get(userId) ?? newRetryState();
  byUser.set(userId, found);
  return found;
}
