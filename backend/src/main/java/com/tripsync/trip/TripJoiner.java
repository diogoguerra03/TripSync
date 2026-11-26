package com.tripsync.trip;

import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * The part of the trip feature the invitee side of invitations needs (accepting an invitation adds a member).
 * Like {@link TripOwnership} it keeps {@link TripRepository} and {@link TripMemberRepository} package-private
 * and exposes no user data. Every method must run in the caller's transaction: the class is
 * {@code @Transactional(MANDATORY)}, so calling it outside one fails fast (the only caller,
 * InviteeInvitationService, uses a TransactionTemplate; the bean is proxied, so callers must use the injected
 * instance).
 *
 * <p>Lock order (see {@link TripRepository}): {@link #lockTrip} first, then the invitation row, then member
 * rows. All member-count decisions are taken under the trip row lock, so concurrent accepts of one trip are
 * serialised and the cap of {@link TripOwnership#MEMBER_LIMIT} is exact; leaving/removal take the same lock, so
 * they are serialised with accepts too.
 */
@Component
@Transactional(propagation = Propagation.MANDATORY)
public class TripJoiner {

    /** Outcome of {@link #addMemberIfRoom}. */
    public enum JoinResult {
        /** A new MEMBER row was inserted. */
        ADDED,
        /** The user already belongs to the trip (any role); nothing was written. */
        ALREADY_MEMBER,
        /** The user is not a member and the trip has {@link TripOwnership#MEMBER_LIMIT} members. */
        FULL
    }

    private final TripRepository trips;
    private final TripMemberRepository members;

    TripJoiner(TripRepository trips, TripMemberRepository members) {
        this.trips = trips;
        this.members = members;
    }

    /**
     * SELECT ... FOR UPDATE of the trip row (waits for concurrent writers of the trip).
     *
     * @return false when the trip does not exist (any more)
     */
    public boolean lockTrip(UUID tripId) {
        return trips.lockById(tripId).isPresent();
    }

    /**
     * Inserts the user as a plain MEMBER when the trip has fewer than {@link TripOwnership#MEMBER_LIMIT}
     * members, in ONE statement (count and insert), with ON CONFLICT DO NOTHING so a row that exists is never an
     * error. Call it under {@link #lockTrip}. An existing member is {@code ALREADY_MEMBER} even in a full trip.
     *
     * <p>The second attempt is defensive. Leave and removal take the trip lock too, so under it no member row can
     * appear or disappear between the insert and {@code findRole}; should a writer ever skip the lock, a retry
     * answers correctly instead of a spurious trip_full. The cap cannot be exceeded: every insert re-counts.
     */
    public JoinResult addMemberIfRoom(UUID tripId, UUID userId) {
        for (int attempt = 0; attempt < 2; attempt++) {
            if (members.insertMemberIfRoom(tripId, userId, TripOwnership.MEMBER_LIMIT) == 1) {
                return JoinResult.ADDED;
            }
            if (members.findRole(tripId, userId).isPresent()) {
                return JoinResult.ALREADY_MEMBER;
            }
        }
        return JoinResult.FULL;
    }

    /** The user's current role in the trip, empty if not a member. A fresh statement every time. */
    public Optional<TripRole> roleOf(UUID tripId, UUID userId) {
        return members.findRole(tripId, userId);
    }
}
