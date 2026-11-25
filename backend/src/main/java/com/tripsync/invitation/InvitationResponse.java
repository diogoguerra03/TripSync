package com.tripsync.invitation;

import java.time.Instant;
import java.util.UUID;

/**
 * Owner's view of an invitation. {@code status} is the effective status: PENDING, ACCEPTED, DECLINED, REVOKED
 * or EXPIRED, where a PENDING invitation past its {@code expiresAt} is already reported as EXPIRED.
 * inviteeEmail is what the owner typed, normalized (trimmed, lower-case, NFC); it is null for a user-bound
 * invitation, whose invitee is identified by user id and shown by {@code inviteeUsername} (display only, may be
 * null; never the user's email). {@code inviteeType} is EMAIL or USER. Instants are UTC.
 */
public record InvitationResponse(
        UUID id,
        UUID tripId,
        String inviteeType,
        String inviteeEmail,
        String inviteeUsername,
        String status,
        Instant createdAt,
        Instant lastSentAt,
        Instant expiresAt) {

    static InvitationResponse from(Invitation i) {
        return new InvitationResponse(i.id(), i.tripId(), i.userBound() ? "USER" : "EMAIL",
                i.inviteeEmail(), i.inviteeUsername(), i.status().name(), i.createdAt(),
                i.lastSentAt(), i.expiresAt());
    }

    @Override
    public String toString() {
        return "InvitationResponse[" + id + "]";
    }
}
