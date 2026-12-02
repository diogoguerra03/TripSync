package com.tripsync.trip;

import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * What the bookings need of a trip beyond "any current member" ({@link TripParticipation}): whether the caller owns
 * it, for who may delete a booking. As of the caller's transaction: its snapshot, or under the trip lock, where it
 * holds until the write commits.
 */
@Component
public class TripBookings {

    private final TripAccess access;

    TripBookings(TripAccess access) {
        this.access = access;
    }

    /** @throws TripNotFoundException the CALLER is not a member (or the trip does not exist) */
    public boolean isOwner(UUID callerId, UUID tripId) {
        return access.requireMember(callerId, tripId).role() == TripRole.OWNER;
    }
}
