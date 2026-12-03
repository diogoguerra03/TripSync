package com.tripsync.trip;

import java.util.UUID;

/**
 * How a write tells the open clients of a trip about itself. Call it inside the transaction of the write, only when
 * something is really written: nothing is delivered before the commit, and nothing at all after a rollback. Calling it
 * without a transaction is a programming error and throws. Delivery never fails the write.
 */
public interface TripChanges {

    /** These areas of the trip changed. */
    void changed(UUID tripId, TripArea... areas);

    /** This account stopped being a member: its subscriptions to the trip end. */
    void memberRemoved(UUID tripId, UUID userId);

    /** The trip is gone: every subscription to it ends. */
    void tripDeleted(UUID tripId);
}
