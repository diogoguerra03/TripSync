package com.tripsync.invitation;

import java.util.UUID;

/**
 * What a notifier is told: that an invitation was created, by id only. Deliberately no email, no link and no
 * secret: a sender that needs the recipient re-reads the invitation by id after the commit.
 */
public record InvitationNotification(UUID invitationId, UUID tripId) {
}
