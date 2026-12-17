import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { bookingKeys } from '@/features/bookings/bookingCache';
import { checklistKeys } from '@/features/checklists/checklistCache';
import { financeKeys } from '@/features/expenses/financeCache';
import { invitationKeys } from '@/features/invitations/invitationKeys';
import { itineraryKeys } from '@/features/itinerary/itineraryCache';
import { memberKeys } from '@/features/members/memberKeys';

import { tripKeys } from './useTrips';

/**
 * Reads again, through the app's own queries, what a pull-to-refresh is for. Only queries that a
 * mounted, enabled screen is observing are read (`type: 'active'`): a hidden section asks the
 * server nothing, exactly as before. A read already on its way is joined, not restarted
 * (`cancelRefetch: false`), so a pull never races the live updates or the Refresh buttons.
 * Nothing is reset or removed: what is on screen stays until newer data replaces it, and a failed
 * read leaves it in place for the screen's own "couldn't refresh" notice. Never rejects.
 */
export async function refetchActive(client: QueryClient, keys: readonly QueryKey[]): Promise<void> {
  await Promise.all(
    keys.map((queryKey) =>
      client
        .refetchQueries({ queryKey, type: 'active' }, { cancelRefetch: false, throwOnError: false })
        .catch(() => undefined),
    ),
  );
}

export type TripSection =
  'overview' | 'itinerary' | 'bookings' | 'expenses' | 'checklists' | 'members';

/** The trip itself and the data of the section being looked at. */
export function tripRefreshKeys(
  userId: string | null,
  tripId: string,
  section: TripSection,
): QueryKey[] {
  const detail = tripKeys.detail(userId, tripId);
  switch (section) {
    case 'overview':
      return [detail];
    case 'itinerary':
      return [detail, itineraryKeys.trip(userId, tripId)];
    case 'bookings':
      return [detail, bookingKeys.trip(userId, tripId)];
    case 'expenses':
      return [detail, financeKeys.trip(userId, tripId)];
    case 'checklists':
      return [detail, checklistKeys.trip(userId, tripId)];
    case 'members':
      return [detail, memberKeys.list(userId, tripId), memberKeys.allInvitations(userId, tripId)];
  }
}

/** My Trips: the trips and the invitations waiting for the user. */
export function myTripsRefreshKeys(userId: string | null): QueryKey[] {
  return [tripKeys.list(userId), invitationKeys.mine(userId)];
}
