package com.tripsync.invitation;

import java.time.Instant;
import java.util.UUID;

/**
 * Owner's view of an invitation. {@code status} is the effective status: PENDING, ACCEPTED, DECLINED, REVOKED
 * or EXPIRED, where a PENDING invitation past its {@code expiresAt} is already reported as EXPIRED.
 * inviteeEmail is what the owner typed, normalized (trimmed, lower-case, NFC). Instants are UTC.
 */
public record InvitationResponse(
        UUID id,
        UUID tripId,
        String inviteeEmail,
        String status,
        Instant createdAt,
        Instant lastSentAt,
        Instant expiresAt) {

    static InvitationResponse from(Invitation i) {
        return new InvitationResponse(i.id(), i.tripId(), i.inviteeEmail(), i.status().name(), i.createdAt(),
                i.lastSentAt(), i.expiresAt());
    }

    @Override
    public String toString() {
        return "InvitationResponse[" + id + "]";
    }
}
