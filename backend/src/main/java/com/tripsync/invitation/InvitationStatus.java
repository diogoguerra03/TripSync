package com.tripsync.invitation;

/**
 * Stored status of an invitation. The status the API reports is the EFFECTIVE one: a stored PENDING whose
 * expires_at has passed is reported as EXPIRED (see {@link Invitation#status()}).
 */
enum InvitationStatus {
    PENDING, ACCEPTED, DECLINED, REVOKED, EXPIRED
}
