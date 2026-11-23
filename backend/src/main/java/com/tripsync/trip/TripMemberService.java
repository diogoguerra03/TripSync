package com.tripsync.trip;

import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Limit;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;

/**
 * Membership operations. Authorization decisions are made here through {@link TripAccess} (or by the
 * membership predicate of the statement itself), never by the controller, and every rule is: non-member ==
 * missing trip == 404 with identical bodies; a member without the needed role == 403.
 *
 * <p>No ambient transaction and no explicit lock. Removing a member is ONE atomic row-level statement
 * ({@link TripMemberRepository#deleteMember}), which is what makes the races safe without locking the trip:
 * two concurrent removals of the same row (leave vs owner removal, or two removals) serialise on the row
 * lock and exactly one gets 1, the other gets 0 and answers 404; a removal racing with the deletion of the
 * trip serialises on the member row (the trip's cascade waits for it, or the removal finds 0 rows) and
 * never fails; the OWNER row can never be matched by it, and the owner's role cannot change while the trip
 * exists, so the owner check made before the delete cannot go stale. Revocation is immediate: the next
 * membership read is a new statement. Should an operation ever need the trip row too, the lock ordering of
 * {@link TripRepository} applies (trip row first, then member rows).
 */
@Service
public class TripMemberService {

    private final TripMemberRepository members;
    private final TripAccess access;

    TripMemberService(TripMemberRepository members, TripAccess access) {
        this.members = members;
        this.access = access;
    }

    /**
     * The members of the trip for one of its members (owner included), at most
     * {@value TripMemberRepository#MEMBER_LIMIT}. Membership is checked by the same statement that lists.
     *
     * @throws TripNotFoundException missing or the caller is not a member
     */
    List<MemberView> list(Jwt jwt, UUID tripId) {
        List<MemberView> result = members.findMembers(tripId, TripService.subject(jwt), Limit.of(TripMemberRepository.MEMBER_LIMIT));
        if (result.isEmpty()) {
            throw new TripNotFoundException(); // the owner is always listed, so empty means "not a member"
        }
        return result;
    }

    /**
     * OWNER only: removes a plain member.
     *
     * @throws TripNotFoundException missing trip or the caller is not a member
     * @throws TripForbiddenException the caller is a plain member
     * @throws MemberNotFoundException the target is not a member (also: removed concurrently, repeated call)
     * @throws TripConflictException the target is the OWNER (including the owner removing themself)
     */
    void remove(Jwt jwt, UUID tripId, UUID targetUserId) {
        access.requireOwner(TripService.subject(jwt), tripId);
        if (members.deleteMember(tripId, targetUserId) == 1) {
            return;
        }
        if (members.findRole(tripId, targetUserId).isPresent()) {
            throw TripConflictException.ownerCannotBeRemoved(); // only the OWNER row survives deleteMember
        }
        throw new MemberNotFoundException();
    }

    /**
     * A plain member leaves. A repeated call is a 404 (no longer a member), exactly like for an outsider.
     *
     * @throws TripNotFoundException missing trip or the caller is not (or no longer) a member
     * @throws TripConflictException the caller is the OWNER (the owner's membership goes with the trip)
     */
    void leave(Jwt jwt, UUID tripId) {
        UUID caller = TripService.subject(jwt);
        if (members.deleteMember(tripId, caller) == 1) {
            return;
        }
        if (members.findRole(tripId, caller).isPresent()) {
            throw TripConflictException.ownerCannotLeave();
        }
        throw new TripNotFoundException();
    }
}
