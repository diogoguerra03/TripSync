package com.tripsync.email;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/**
 * What the invitation email is made of, read at send time (so an edit, a revoke or an expiry between queueing and
 * sending is honoured). {@code recipientEmail} is the address the owner typed or, for a user-bound invitation, the
 * address of the user's own account (never shown to the owner). Never printed.
 */
record InvitationEmailData(UUID invitationId, UUID inviterId, boolean open, boolean voided, String recipientEmail,
        String tripName, String destinationCity, String destinationCountry, LocalDate startDate, LocalDate endDate,
        String inviterName, Instant expiresAt) {

    @Override
    public String toString() {
        return "InvitationEmailData[redacted]";
    }
}
