import type { QueryClient } from '@tanstack/react-query';

import { ApiError } from '@/api/client';
import type { InvitationDto, InvitationFilter } from '@/api/collaboration';
import { isTripUnavailable } from '@/api/describeError';
import { dropUnavailableTrip } from '@/features/trips/tripCache';
import { tripKeys } from '@/features/trips/useTrips';

import { memberKeys } from './memberKeys';
import { isUserNotFound } from './messages';

/**
 * Cache edits for one user's collaboration data. Like `tripCache`, every function takes the user
 * the request was made for and only changes entries that exist (an updater that returns
 * `undefined` creates nothing), so a late answer cannot bring back what sign-out cleared.
 */

const FILTERS: InvitationFilter[] = ['PENDING', 'ALL'];

function patchLists(
  client: QueryClient,
  owner: string | null,
  tripId: string,
  patch: (items: InvitationDto[], filter: InvitationFilter) => InvitationDto[],
) {
  for (const filter of FILTERS) {
    client.setQueryData<InvitationDto[]>(memberKeys.invitations(owner, tripId, filter), (old) =>
      old ? patch(old, filter) : undefined,
    );
  }
}

/** A new invitation is the newest: first in both lists. */
export function addInvitation(
  client: QueryClient,
  owner: string | null,
  tripId: string,
  invitation: InvitationDto,
) {
  patchLists(client, owner, tripId, (items) => [
    invitation,
    ...items.filter((i) => i.id !== invitation.id),
  ]);
}

/** The server's answer for one invitation (a resend moved its `lastSentAt`) replaces the old row. */
export function replaceInvitation(
  client: QueryClient,
  owner: string | null,
  tripId: string,
  invitation: InvitationDto,
) {
  patchLists(client, owner, tripId, (items) =>
    items.map((i) => (i.id === invitation.id ? invitation : i)),
  );
}

/** Revoked: gone from the open list, shown as REVOKED in the full one. */
export function markRevoked(
  client: QueryClient,
  owner: string | null,
  tripId: string,
  invitationId: string,
) {
  patchLists(client, owner, tripId, (items, filter) =>
    filter === 'PENDING'
      ? items.filter((i) => i.id !== invitationId)
      : items.map((i) => (i.id === invitationId ? { ...i, status: 'REVOKED' as const } : i)),
  );
}

/** Reads every invitation list of the trip again (the ones on screen now, the rest when next shown). */
export function refreshInvitations(client: QueryClient, owner: string | null, tripId: string) {
  return client.invalidateQueries({ queryKey: memberKeys.allInvitations(owner, tripId) });
}

/** Where a refused request was aimed: the trip's lists, a new invitation, or one invitation. */
export type AccessScope = 'read' | 'create' | 'invitation';

/**
 * What a refusal means for the caches:
 *
 * - 403: the role changed (no longer the owner). The trip (carries `role`) and its members are
 *   read again; the owner-only lists are left alone, they would only be refused again.
 * - 404 (or 400, a malformed id, for a `read`) on the trip itself: the trip is not available to
 *   this account (`dropUnavailableTrip`, the same path `useTrip` leads to). A 400 answering a
 *   `create` is the identity being refused, not the trip, and so is its 404 `user_not_found`.
 * - 404 on one `invitation`: the invitation is gone, or the trip is: the lists and the trip are
 *   read again, and the trip's own answer decides which.
 */
export function reactToAccessError(
  client: QueryClient,
  owner: string | null,
  tripId: string,
  error: unknown,
  scope: AccessScope = 'read',
) {
  if (!(error instanceof ApiError) || error.kind !== 'http') return;
  if (error.status === 403) {
    void client.invalidateQueries({ queryKey: tripKeys.detail(owner, tripId) });
    void client.invalidateQueries({ queryKey: memberKeys.list(owner, tripId), exact: true });
    return;
  }
  if (scope === 'invitation') {
    if (error.status !== 404) return;
    void refreshInvitations(client, owner, tripId);
    void client.invalidateQueries({ queryKey: tripKeys.detail(owner, tripId) });
    return;
  }
  const tripGone =
    scope === 'create' ? error.status === 404 && !isUserNotFound(error) : isTripUnavailable(error);
  if (tripGone) {
    dropUnavailableTrip(client, owner, tripId);
  }
}
