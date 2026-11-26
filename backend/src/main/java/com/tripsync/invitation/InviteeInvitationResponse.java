package com.tripsync.invitation;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/**
 * What the invitee sees: { id, status (effective PENDING|ACCEPTED|DECLINED|REVOKED|EXPIRED), createdAt, expiresAt,
 * trip { name, destinationCity, destinationCountry, startDate, endDate }, invitedBy { displayName } }.
 * Nothing else: see {@link InviteeInvitation}.
 *
 * <p>REVOKED: the owner withdrew the invitation, so the private preview is hidden. The JSON then has ONLY
 * {@code id, status:"REVOKED", createdAt, expiresAt}; the {@code trip} and {@code invitedBy} keys are OMITTED
 * (not null) thanks to {@code NON_NULL}. Clients must treat both as optional and render a status-only card for
 * REVOKED. Every other status (PENDING, ACCEPTED, DECLINED, EXPIRED) keeps the full preview, except for an
 * account that left or was removed after the invitation was created: those keys are omitted for it too.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record InviteeInvitationResponse(UUID id, String status, Instant createdAt, Instant expiresAt, TripPreview trip,
        Inviter invitedBy) {

    public record TripPreview(String name, String destinationCity, String destinationCountry, LocalDate startDate,
            LocalDate endDate) {
    }

    public record Inviter(String displayName) {
    }

    static InviteeInvitationResponse from(InviteeInvitation i) {
        // No trip name: the preview was withheld (a departed member), whatever the status.
        if (i.status() == InvitationStatus.REVOKED || i.tripName() == null) {
            return new InviteeInvitationResponse(i.id(), i.status().name(), i.createdAt(), i.expiresAt(), null, null);
        }
        return new InviteeInvitationResponse(i.id(), i.status().name(), i.createdAt(), i.expiresAt(),
                new TripPreview(i.tripName(), i.destinationCity(), i.destinationCountry(), i.startDate(), i.endDate()),
                new Inviter(i.inviterDisplayName()));
    }
}
