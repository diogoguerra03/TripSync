/**
 * Query keys of the signed-in user's own invitations (the invitee side). Like `tripKeys` they start
 * with the user's id, so one account can never read another's entries, and everything is dropped
 * when the user changes (see `CacheIsolation` in `QueryProvider`).
 */
export const invitationKeys = {
  all: (userId: string | null) => ['invitations', userId] as const,
  /** The inbox: pending, unexpired invitations. */
  mine: (userId: string | null) => ['invitations', userId, 'mine'] as const,
  detail: (userId: string | null, invitationId: string) =>
    ['invitations', userId, 'detail', invitationId] as const,
};
