package com.tripsync.trip;

import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Limit;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;

/**
 * The public face of the trip feature for its money: the currency and budget of a trip, the caller's role and the
 * current members. Same rules and lock order as {@link TripParticipation} (any member) and {@link TripOwnership}
 * (owner): a missing trip and a non-member are the same 404.
 */
@Component
public class TripFinances {

    /** @param owner whether the CALLER owns the trip */
    public record State(boolean owner, String currency, Long budgetMinor) {
    }

    /** A current member: no email, as in the member list. */
    public record Member(UUID userId, String displayName, boolean owner) {
    }

    private final TripParticipation participation;
    private final TripOwnership ownership;
    private final TripRepository trips;
    private final TripMemberRepository members;

    TripFinances(TripParticipation participation, TripOwnership ownership, TripRepository trips,
            TripMemberRepository members) {
        this.participation = participation;
        this.ownership = ownership;
        this.trips = trips;
        this.members = members;
    }

    /** The 403 of a member who lacks the permission an operation needs; identical to every other one. */
    public static ErrorResponseException forbidden() {
        return new TripForbiddenException();
    }

    /**
     * No lock: as of the caller's transaction snapshot, or of now.
     *
     * @throws TripNotFoundException missing or not a member
     */
    public State read(UUID userId, UUID tripId) {
        TripRepository.FinanceRow row = trips.findFinance(tripId, userId).orElseThrow(TripNotFoundException::new);
        return new State(TripRole.OWNER.name().equals(row.getRole()), row.getCurrency(), row.getBudgetMinor());
    }

    /**
     * The trip lock for a member's write (see {@link TripParticipation#lockAsMember}), and what holds under it.
     *
     * @throws TripNotFoundException the trip is gone or the user is not (or no longer) a member
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public State lockAsMember(UUID userId, UUID tripId) {
        participation.lockAsMember(userId, tripId);
        return read(userId, tripId);
    }

    /**
     * The same for an owner's write.
     *
     * @throws TripForbiddenException a member that is not (or no longer) the owner
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public State lockAsOwner(UUID userId, UUID tripId) {
        ownership.lockAsOwner(userId, tripId);
        return read(userId, tripId);
    }

    /** Only under {@link #lockAsOwner}. The database refuses another currency once a financial record exists. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void changeSettings(UUID userId, UUID tripId, String currency, Long budgetMinor) {
        if (trips.setFinanceAsOwner(tripId, userId, currency, budgetMinor) != 1) {
            throw new TripNotFoundException(); // cannot happen under the row lock; never a 500 if it does
        }
    }

    /**
     * The current members, owner first, then by when they joined; the caller has to be one.
     *
     * @throws TripNotFoundException missing or not a member
     */
    public List<Member> members(UUID userId, UUID tripId) {
        List<Member> current = members.findMembers(tripId, userId, Limit.of(TripMemberRepository.MEMBER_LIMIT))
                .stream()
                .map(m -> new Member(m.userId(), m.displayName(), m.role() == TripRole.OWNER))
                .toList();
        if (current.isEmpty()) {
            throw new TripNotFoundException(); // the owner is always listed, so empty means "not a member"
        }
        return current;
    }
}
