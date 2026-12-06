package com.tripsync.trip;

import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;

/**
 * The public face of the trip feature for features whose rule is simply "any current member", OWNER or MEMBER
 * alike (the itinerary). Same convention as {@link TripOwnership}: the caller's immutable user id first, taken
 * from the JWT subject, never from the request. A trip that does not exist and a trip the user is not a member of
 * are indistinguishable (the same {@link TripNotFoundException}: 404, identical bodies); no member is ever
 * refused with a 403, because there is no role to check.
 *
 * <p>Writes follow the one pattern of the application: check without a lock (a non-member never takes or waits
 * for a lock), lock the trip row, check again with a new statement, then write. The lock order is unchanged
 * (see {@link TripRepository}: trip row first, then everything else), and it is the same row that removal,
 * leaving, ownership transfer, date changes and deletion take, so a write of a member never commits after that
 * member was removed. This relies on READ COMMITTED (the application default), where each statement after the
 * lock sees what was committed while waiting: a writing caller must not raise the isolation level of its transaction, nor
 * make it read-only.
 *
 * <p>A refusal is a runtime exception: inside {@link #lockAsMember} it marks the caller's transaction
 * rollback-only, so a caller must let it propagate, not catch it and carry on.
 */
@Component
public class TripParticipation {

    private final TripAccess access;
    private final TripRepository trips;
    private final TripMemberRepository members;

    TripParticipation(TripAccess access, TripRepository trips, TripMemberRepository members) {
        this.access = access;
        this.trips = trips;
        this.members = members;
    }

    /**
     * The accounts that are members now, owner included; empty for a trip that does not exist. For live
     * delivery: it authorizes no request, and nothing is held once it returns.
     */
    public Set<UUID> memberIds(UUID tripId) {
        return members.findMemberIds(tripId);
    }

    /**
     * The one "no such trip for you" answer, for a caller whose own membership-bound query found nothing: it has
     * to be indistinguishable from what the checks here throw.
     */
    public static ErrorResponseException tripNotFound() {
        return new TripNotFoundException();
    }

    /**
     * Cheap authorization check without a lock; no transaction needed. A point in time only: it does not keep
     * the membership from ending, so it never authorizes a write on its own.
     *
     * @throws TripNotFoundException the user is not a member (or the trip does not exist)
     */
    public void requireMember(UUID userId, UUID tripId) {
        access.requireMember(userId, tripId);
    }

    /**
     * The trip's destination country (ISO 3166-1 alpha-2) as one membership-bound statement, so it both authorizes
     * a read and answers it. No lock and no transaction of its own: nothing is held once it returns.
     *
     * @throws TripNotFoundException the user is not a member (or the trip does not exist)
     */
    public String destinationCountryForMember(UUID userId, UUID tripId) {
        return trips.findDestinationCountryAccessible(tripId, userId).orElseThrow(TripNotFoundException::new);
    }

    /**
     * The trip's destination (city and country) as one membership-bound statement, like
     * {@link #destinationCountryForMember}.
     *
     * @throws TripNotFoundException the user is not a member (or the trip does not exist)
     */
    public TripDestination destinationForMember(UUID userId, UUID tripId) {
        return trips.findDestinationAccessible(tripId, userId).orElseThrow(TripNotFoundException::new);
    }

    /**
     * The trip's dates as one membership-bound statement, for reads. No lock: as of the caller's transaction
     * snapshot, or of now.
     *
     * @throws TripNotFoundException the user is not a member (or the trip does not exist)
     */
    public TripDates datesForMember(UUID userId, UUID tripId) {
        return trips.findDatesAccessible(tripId, userId).orElseThrow(TripNotFoundException::new);
    }

    /**
     * Locks the trip row for a member's write and returns the trip's dates as they are under the lock. Checks
     * membership, locks (SELECT ... FOR UPDATE, waiting for any concurrent writer), checks membership again and
     * only then reads the dates. The lock is held until the caller's transaction ends, so the membership and the
     * dates cannot change before the caller's write commits.
     *
     * @throws org.springframework.transaction.IllegalTransactionStateException no active transaction
     * @throws TripNotFoundException the trip is gone or the user is not (or no longer) a member
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public TripDates lockAsMember(UUID userId, UUID tripId) {
        access.requireMember(userId, tripId);
        trips.lockById(tripId).orElseThrow(TripNotFoundException::new);
        access.requireMember(userId, tripId);
        return trips.findDatesAccessible(tripId, userId).orElseThrow(TripNotFoundException::new);
    }
}
