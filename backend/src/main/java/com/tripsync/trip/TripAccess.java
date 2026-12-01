package com.tripsync.trip;

import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The authorization rule of the trip feature, in one place (services call it; controllers never decide):
 *
 * <ul>
 *   <li>a user who is not a member of the trip and a trip that does not exist are indistinguishable:
 *       {@link TripNotFoundException} (404, identical bodies);</li>
 *   <li>a member who lacks the role an operation needs gets {@link TripForbiddenException} (403).</li>
 * </ul>
 *
 * The answer comes from the membership table only, never from a client-supplied value, and is read with a
 * fresh statement each time (no caching), so a removal is effective for the next call. It takes no lock.
 */
@Component
public class TripAccess {

    private final TripMemberRepository members;

    TripAccess(TripMemberRepository members) {
        this.members = members;
    }

    /** @throws TripNotFoundException the user is not a member (or the trip does not exist) */
    TripMembership requireMember(UUID userId, UUID tripId) {
        TripRole role = members.findRole(tripId, userId).orElseThrow(TripNotFoundException::new);
        return new TripMembership(tripId, userId, role);
    }

    /** Whether the user is a current member; refuses nothing, for a caller already authorized for the trip. */
    boolean isMember(UUID userId, UUID tripId) {
        return members.findRole(tripId, userId).isPresent();
    }

    /**
     * @throws TripNotFoundException the user is not a member (or the trip does not exist)
     * @throws TripForbiddenException the user is a member but not the OWNER
     */
    TripMembership requireOwner(UUID userId, UUID tripId) {
        return requireMember(userId, tripId).requireOwner();
    }
}
