import type { InvitationStatus } from '@/api/collaboration';

/**
 * Only the server's status is shown and acted on (a pending invitation past its expiry already
 * arrives as EXPIRED): the device clock is never used to guess, it may be wrong.
 */
export const INVITATION_STATUS_LABEL: Record<InvitationStatus, string> = {
  PENDING: 'Pending',
  ACCEPTED: 'Accepted',
  DECLINED: 'Declined',
  REVOKED: 'Revoked',
  EXPIRED: 'Expired',
};

/** Only a finished, happy ending is colored; every other status is a plain description. */
export function invitationTone(status: InvitationStatus): 'success' | 'neutral' {
  return status === 'ACCEPTED' ? 'success' : 'neutral';
}
