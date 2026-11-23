package com.tripsync.trip;

import java.util.UUID;

/** The caller's membership of one trip, as proven by {@link TripAccess}. */
record TripMembership(UUID tripId, UUID userId, TripRole role) {

    /** @throws TripForbiddenException if the caller is a plain member */
    TripMembership requireOwner() {
        if (role != TripRole.OWNER) {
            throw new TripForbiddenException();
        }
        return this;
    }
}
