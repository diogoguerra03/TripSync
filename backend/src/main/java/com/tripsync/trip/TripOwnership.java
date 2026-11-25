package com.tripsync.trip;

import com.tripsync.auth.EmailRules;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The small public face of the trip feature for the invitation feature (invitations live in their own
 * package; they must not reach {@link TripAccess}, {@link TripRepository} or {@link TripMemberRepository},
 * which stay package-private). It exposes only what owner-managed invitations need and nothing about users:
 * the 404/403 authorization rule, the trip row lock, the member count and the "is this email / user a member"
 * predicates. Member emails never leave this package.
 *
 * <p>Lock order (see {@link TripRepository}): trip row first, then everything else. {@link #lockAsOwner}
 * is the trip-row step for invitation writes.
 */
@Component
public class TripOwnership {

    /** Maximum number of members of a trip, owner included (also the size of the member list). */
    public static final int MEMBER_LIMIT = TripMemberRepository.MEMBER_LIMIT;

    private final TripAccess access;
    private final TripRepository trips;
    private final TripMemberRepository members;

    TripOwnership(TripAccess access, TripRepository trips, TripMemberRepository members) {
        this.access = access;
        this.trips = trips;
        this.members = members;
    }

    /**
     * Cheap authorization check without a lock (a non-member never takes or waits for a lock).
     *
     * @throws TripNotFoundException the user is not a member (or the trip does not exist)
     * @throws TripForbiddenException the user is a member but not the OWNER
     */
    public void requireOwner(UUID userId, UUID tripId) {
        access.requireOwner(userId, tripId);
    }

    /**
     * Locks the trip row (SELECT ... FOR UPDATE, waiting for any concurrent writer) and re-reads the caller's
     * role with a fresh statement, so everything committed while waiting is honoured. MUST run inside the
     * caller's transaction; the lock is held until it ends.
     *
     * @throws TripNotFoundException the trip is gone (deleted while waiting) or the user is no longer a member
     * @throws TripForbiddenException the user is a member but not the OWNER
     */
    public void lockAsOwner(UUID userId, UUID tripId) {
        trips.lockById(tripId).orElseThrow(TripNotFoundException::new);
        access.requireOwner(userId, tripId);
    }

    /** Number of members of the trip, owner included. */
    public int memberCount(UUID tripId) {
        return Math.toIntExact(members.countMembers(tripId));
    }

    /** Whether this user is a member of the trip, whatever the role. */
    public boolean hasMember(UUID tripId, UUID userId) {
        return members.findRole(tripId, userId).isPresent();
    }

    /**
     * Whether one of the trip's members has this email. Both sides go through {@link EmailRules} (the same
     * normalization the invitation uses), compared in memory; no member email is returned or logged.
     *
     * @param normalizedEmail an already normalized email
     */
    public boolean hasMemberWithEmail(UUID tripId, String normalizedEmail) {
        return members.findMemberEmails(tripId).stream()
                .map(EmailRules::normalizeOrNull)
                .anyMatch(normalizedEmail::equals);
    }
}
