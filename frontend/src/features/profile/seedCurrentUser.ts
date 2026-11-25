import type { QueryClient } from '@tanstack/react-query';

import type { Me } from '@/api/me';

import { meKeys } from './useCurrentUser';

/** A complete account (username chosen), as the server returns it. Test support. */
export function completeMe(id: string, over: Partial<Me> = {}): Me {
  return {
    id,
    email: `${id}@example.com`,
    displayName: `Name of ${id}`,
    createdAt: '2026-01-01T00:00:00Z',
    username: `name.of.${id}`,
    usernameRequired: false,
    usernameChangeableAt: null,
    ...over,
  };
}

/**
 * Test support for suites that exercise the app BEHIND the username gate through the real
 * `RootNavigator`: puts a complete current user (fresh, so no request is made) into the cache of the
 * given users, so the gate opens on the first render. Suites about the gate itself do not use this.
 */
export function seedCurrentUsers(client: QueryClient, ...ids: string[]): void {
  for (const id of ids.length ? ids : ['user-1', 'user-2']) {
    client.setQueryData(meKeys.current(id), completeMe(id));
  }
}
