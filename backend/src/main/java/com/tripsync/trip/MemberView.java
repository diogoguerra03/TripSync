package com.tripsync.trip;

import java.time.Instant;
import java.util.UUID;

/** A member of a trip with the display name of the user (never the email). */
record MemberView(UUID userId, String displayName, TripRole role, Instant joinedAt) {
}
