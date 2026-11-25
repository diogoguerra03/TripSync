import type { InvitationDto } from '@/api/collaboration';

/** For a user-bound invitation whose user has no username. */
export const UNNAMED_INVITEE_LABEL = 'TripSync user';

/**
 * What the owner sees as the invitee: the email of an email-bound invitation, `@username` of a
 * user-bound one. Presentation only: never an identifier, and never used to decide access.
 */
export function formatInviteeIdentity(invitation: InvitationDto): string {
  if (invitation.inviteeType === 'EMAIL') return invitation.inviteeEmail;
  const username = invitation.inviteeUsername?.trim();
  return username ? `@${username}` : UNNAMED_INVITEE_LABEL;
}
