package com.tripsync.invitation;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/**
 * An invitation as its invitee sees it: the whitelist of what may be shown before accepting. Deliberately no
 * trip id, owner id, description, member data, inviter id/email or invitee email. {@code status} is the
 * effective status (a stored PENDING past its expiry is EXPIRED, derived with the database clock).
 */
record InviteeInvitation(UUID id, InvitationStatus status, Instant createdAt, Instant expiresAt, String tripName,
        String destinationCity, String destinationCountry, LocalDate startDate, LocalDate endDate,
        String inviterDisplayName) {

    /** Only id, status, createdAt and expiresAt (REVOKED previews, departed members): trip and inviter details are null. */
    InviteeInvitation withoutPrivateDetails() {
        return new InviteeInvitation(id, status, createdAt, expiresAt, null, null, null, null, null, null);
    }
}
