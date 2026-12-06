import type { QueryClient } from '@tanstack/react-query';

import type { InviteeInvitationDto } from '@/api/invitations';
import { dropBookings } from '@/features/bookings/bookingCache';
import { dropChecklists } from '@/features/checklists/checklistCache';
import { dropFinance } from '@/features/expenses/financeCache';
import { dropItinerary } from '@/features/itinerary/itineraryCache';
import { dropRoutes } from '@/features/itinerary/routeCache';
import { dropInsights } from '@/features/planning/planningCache';
import { memberKeys } from '@/features/members/memberKeys';
import { tripKeys } from '@/features/trips/useTrips';

import { invitationKeys } from './invitationKeys';

/**
 * Cache edits for one user's invitations. Like `tripCache`, every function takes the user the
 * request was made for (not whoever is signed in now) and only changes entries that exist: an
 * updater that returns `undefined` creates nothing, so a late answer cannot bring back what
 * sign-out cleared.
 */

/** The invitation leaves the inbox (answered, or no longer open). */
export function removeFromInbox(client: QueryClient, owner: string | null, invitationId: string) {
  client.setQueryData<InviteeInvitationDto[]>(invitationKeys.mine(owner), (old) =>
    old ? old.filter((i) => i.id !== invitationId) : undefined,
  );
}

/** Reads the inbox and the trip list again (the ones on screen now, the rest when next shown). */
export function refreshLists(client: QueryClient, owner: string | null) {
  void client.invalidateQueries({ queryKey: invitationKeys.mine(owner) });
  void client.invalidateQueries({ queryKey: tripKeys.list(owner) });
}

/**
 * Marks every invitation and the trip list stale without reading them now (`refetchType: 'none'`):
 * whoever shows them next (My Trips when focused again) reads them from the server. Used when the
 * outcome of a response is unknown, so nothing on screen can be trusted. Never sends a POST.
 */
export function markStale(client: QueryClient, owner: string | null) {
  void client.invalidateQueries({ queryKey: invitationKeys.all(owner), refetchType: 'none' });
  void client.invalidateQueries({ queryKey: tripKeys.list(owner), refetchType: 'none' });
}

/**
 * The invitation was accepted: the trip list and the inbox are read again, and the joined trip's
 * own entries are marked stale so its page loads fresh (those left holding a failure are dropped).
 * Membership is never created locally. This invitation's own entry is only marked (the preview is
 * about to be left).
 */
export function afterAccepted(
  client: QueryClient,
  owner: string | null,
  invitationId: string,
  tripId: string,
) {
  removeFromInbox(client, owner, invitationId);
  void client.invalidateQueries({
    queryKey: invitationKeys.detail(owner, invitationId),
    refetchType: 'none',
  });
  refreshLists(client, owner);
  // A "not found" kept from when access was lost would stay on screen (and be announced again)
  // while the entry is merely read again. The members prefix takes the invitation lists too.
  for (const queryKey of [tripKeys.detail(owner, tripId), memberKeys.list(owner, tripId)]) {
    client.removeQueries({ queryKey, type: 'inactive', predicate: (q) => q.state.error !== null });
  }
  void client.invalidateQueries({ queryKey: tripKeys.detail(owner, tripId) });
  void client.invalidateQueries({ queryKey: memberKeys.list(owner, tripId), exact: true });
  // Nothing kept from an earlier membership is shown again.
  dropItinerary(client, owner, tripId);
  dropRoutes(client, owner, tripId);
  dropInsights(client, owner, tripId);
  dropFinance(client, owner, tripId);
  dropChecklists(client, owner, tripId);
  dropBookings(client, owner, tripId);
}

/** The invitation was declined: gone from the inbox; nothing about any trip changes. */
export function afterDeclined(client: QueryClient, owner: string | null, invitationId: string) {
  removeFromInbox(client, owner, invitationId);
  void client.invalidateQueries({
    queryKey: invitationKeys.detail(owner, invitationId),
    refetchType: 'none',
  });
  void client.invalidateQueries({ queryKey: invitationKeys.mine(owner) });
}
