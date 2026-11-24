package com.tripsync.invitation;

import java.util.UUID;

/** Result of accepting: the trip that was joined and the caller's role in it (MEMBER; the real role if idempotent). */
public record AcceptInvitationResponse(UUID tripId, String role) {
}
