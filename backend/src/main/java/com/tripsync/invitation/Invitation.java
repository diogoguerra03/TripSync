package com.tripsync.invitation;

import java.time.Instant;
import java.util.UUID;

/**
 * One invitation as read from the database. {@code status} is the EFFECTIVE status (a stored PENDING that has
 * expired is EXPIRED, derived with the database clock in the same statement, never written by a read);
 * {@code storedStatus} is what the row holds.
 */
record Invitation(UUID id, UUID tripId, String inviteeEmail, InvitationStatus status, InvitationStatus storedStatus,
        Instant createdAt, Instant lastSentAt, Instant expiresAt) {

    /** Never print the invitee's email (it would end up in logs). */
    @Override
    public String toString() {
        return "Invitation[" + id + "]";
    }
}
