import type { InvitationFilter } from '@/api/collaboration';

/**
 * Query keys of a trip's collaboration data. Like `tripKeys` they start with the signed-in user's
 * id, so one account can never read another's entries (and everything is dropped when the user
 * changes, see `QueryProvider`).
 */
export const memberKeys = {
  all: (userId: string | null) => ['members', userId] as const,
  list: (userId: string | null, tripId: string) => ['members', userId, 'trip', tripId] as const,
  /** Every invitation list of the trip (a prefix of `invitations`). */
  allInvitations: (userId: string | null, tripId: string) =>
    ['members', userId, 'trip', tripId, 'invitations'] as const,
  invitations: (userId: string | null, tripId: string, status: InvitationFilter) =>
    ['members', userId, 'trip', tripId, 'invitations', status] as const,
};
