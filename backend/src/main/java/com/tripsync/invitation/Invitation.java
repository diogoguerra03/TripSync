package com.tripsync.invitation;

import java.time.Instant;
import java.util.UUID;

/**
 * One invitation as read from the database. {@code status} is the EFFECTIVE status (a stored PENDING that has
 * expired is EXPIRED, derived with the database clock in the same statement, never written by a read);
 * {@code storedStatus} is what the row holds.
 */
record Invitation(UUID id, UUID tripId, String inviteeEmail, UUID inviteeUserId, String inviteeUsername,
        InvitationStatus status, InvitationStatus storedStatus, Instant createdAt, Instant lastSentAt,
        Instant expiresAt) {

    /**
     * Exactly one invitee identity (the database enforces it too, V7): the email an owner typed, or the immutable
     * id of a user. {@code inviteeUsername} is display-only, read from the user's current row (null if none).
     */
    Invitation {
        if ((inviteeEmail == null) == (inviteeUserId == null)) {
            throw new IllegalArgumentException("an invitation has exactly one invitee identity");
        }
    }

    boolean userBound() {
        return inviteeUserId != null;
    }


    /** Never print the invitee's email (it would end up in logs). */
    @Override
    public String toString() {
        return "Invitation[" + id + "]";
    }
}
