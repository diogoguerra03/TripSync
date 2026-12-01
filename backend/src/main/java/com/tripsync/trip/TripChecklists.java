package com.tripsync.trip;

import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * What the checklists need of a trip beyond "any current member" ({@link TripParticipation}): whether the caller
 * owns it, for deleting a checklist, and whether somebody else is a member, for assigning an item. Both are as of the
 * caller's transaction: its snapshot, or under the trip lock, where they hold until the write commits.
 */
@Component
public class TripChecklists {

    private final TripAccess access;

    TripChecklists(TripAccess access) {
        this.access = access;
    }

    /** @throws TripNotFoundException the CALLER is not a member (or the trip does not exist) */
    public boolean isOwner(UUID callerId, UUID tripId) {
        return access.requireMember(callerId, tripId).role() == TripRole.OWNER;
    }

    /** Only for a caller already authorized for the trip. */
    public boolean isMember(UUID userId, UUID tripId) {
        return access.isMember(userId, tripId);
    }
}
