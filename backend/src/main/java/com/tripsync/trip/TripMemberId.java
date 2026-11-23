package com.tripsync.trip;

import java.io.Serializable;
import java.util.UUID;

/** Composite primary key (trip_id, user_id) of {@link TripMember}. */
record TripMemberId(UUID tripId, UUID userId) implements Serializable {
}
