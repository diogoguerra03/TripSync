package com.tripsync.trip;

import com.tripsync.auth.EmailRules;
import com.tripsync.auth.EmailVerification;
import com.tripsync.auth.EmailVerificationException;
import com.tripsync.auth.VerificationThrottledException;
import com.tripsync.auth.VerifiedEmail;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Limit;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Membership operations. Authorization decisions are made here through {@link TripAccess} (or by the
 * membership predicate of the statement itself), never by the controller, and every rule is: non-member ==
 * missing trip == 404 with identical bodies; a member without the needed role == 403.
 *
 * <p>Removing and leaving are one transaction each (READ COMMITTED): lock the TRIP ROW, delete the member row,
 * then let {@link MemberDeparture} deal with what that account was invited to. Lock order as everywhere (trip
 * row, then invitation and member rows), so they are serialised with invitation create, accept and decline of
 * the trip: an accept that runs first is seen and undone by the removal; one that runs after finds its older
 * invitation void. Without the lock an accept and a removal could deadlock or leave the account a member.
 * Non-members are refused before any lock. The OWNER row is never matched by the delete.
 *
 * <p>Ownership transfer is one transaction under the same lock: the caller's role is read again, then the
 * caller is demoted, the target promoted and trips.owner_id moved. It is not a departure: invitations,
 * departure records and everybody else's membership are not touched. Because every owner-only write reads the
 * role again under this lock, the former owner loses those rights with the commit. A failure anywhere rolls
 * all of it back, and the database independently refuses zero or two owners (V3).
 *
 * <p>Leaving also asks for the caller's verified email, BEFORE the transaction (a network call, never under a
 * lock), so that their email invitations can be revoked at once. It is best effort: if verification is not
 * available the member still leaves, and the departure record still voids those invitations for them. The
 * owner removing someone has no such email and none is guessed.
 */
@Service
public class TripMemberService {

    private final TripMemberRepository members;
    private final TripAccess access;
    private final TripRepository trips;
    private final MemberDeparture departure;
    private final EmailVerification verification;
    private final TransactionTemplate transaction;
    private final TripChanges changes;

    TripMemberService(TripMemberRepository members, TripAccess access, TripRepository trips,
            MemberDeparture departure, EmailVerification verification, TransactionTemplate transaction,
            TripChanges changes) {
        this.members = members;
        this.access = access;
        this.trips = trips;
        this.departure = departure;
        this.verification = verification;
        this.transaction = transaction;
        this.changes = changes;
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
        UUID caller = TripService.subject(jwt);
        access.requireOwner(caller, tripId);
        transaction.executeWithoutResult(status -> {
            lock(tripId);
            access.requireOwner(caller, tripId);
            if (members.deleteMember(tripId, targetUserId) != 1) {
                if (members.findRole(tripId, targetUserId).isPresent()) {
                    throw TripConflictException.ownerCannotBeRemoved(); // only the OWNER row survives deleteMember
                }
                throw new MemberNotFoundException();
            }
            departure.memberDeparted(tripId, targetUserId, null);
            announceDeparture(tripId, targetUserId);
        });
    }

    /**
     * OWNER only: the target MEMBER becomes the OWNER and the caller becomes a MEMBER.
     *
     * @throws TripNotFoundException missing trip or the caller is not a member
     * @throws TripForbiddenException the caller is not (or no longer) the OWNER, e.g. lost a concurrent transfer
     * @throws MemberNotFoundException the target is not a member (also: removed or left concurrently)
     * @throws TripConflictException the target already is the OWNER (the caller naming themself)
     */
    void transferOwnership(Jwt jwt, UUID tripId, UUID targetUserId) {
        UUID caller = TripService.subject(jwt);
        access.requireOwner(caller, tripId);
        transaction.executeWithoutResult(status -> {
            lock(tripId);
            access.requireOwner(caller, tripId);
            TripRole targetRole = members.findRole(tripId, targetUserId).orElseThrow(MemberNotFoundException::new);
            if (targetRole == TripRole.OWNER) {
                throw TripConflictException.targetAlreadyOwner();
            }
            requireOneRow(members.demoteOwner(tripId, caller));
            requireOneRow(members.promoteMember(tripId, targetUserId));
            requireOneRow(trips.changeOwner(tripId, caller, targetUserId));
            changes.changed(tripId, TripArea.membershipAreas());
        });
    }

    /** Cannot fail under the trip lock; if it ever did, the exception rolls the whole transfer back. */
    private static void requireOneRow(int rows) {
        if (rows != 1) {
            throw new IllegalStateException("Ownership transfer changed an unexpected number of rows");
        }
    }

    /**
     * A plain member leaves. A repeated call is a 404 (no longer a member), exactly like for an outsider.
     *
     * @throws TripNotFoundException missing trip or the caller is not (or no longer) a member
     * @throws TripConflictException the caller is the OWNER (the owner's membership goes with the trip)
     */
    void leave(Jwt jwt, UUID tripId) {
        UUID caller = TripService.subject(jwt);
        requireMayLeave(tripId, caller); // before verifying: outsiders and the owner cost no verification
        String email = verifiedEmailIfAvailable(jwt, caller);
        transaction.executeWithoutResult(status -> {
            lock(tripId);
            if (members.deleteMember(tripId, caller) != 1) {
                requireMayLeave(tripId, caller);
                throw new TripNotFoundException();
            }
            departure.memberDeparted(tripId, caller, email);
            announceDeparture(tripId, caller);
        });
    }

    /** The departed account is cut off first, then the others are told. */
    private void announceDeparture(UUID tripId, UUID userId) {
        changes.memberRemoved(tripId, userId);
        changes.changed(tripId, TripArea.membershipAreas());
    }

    private void requireMayLeave(UUID tripId, UUID caller) {
        TripRole role = members.findRole(tripId, caller).orElseThrow(TripNotFoundException::new);
        if (role == TripRole.OWNER) {
            throw TripConflictException.ownerCannotLeave();
        }
    }

    private void lock(UUID tripId) {
        trips.lockById(tripId).orElseThrow(TripNotFoundException::new);
    }

    /** The caller's verified, normalized email, or null. Leaving never depends on it. */
    private String verifiedEmailIfAvailable(Jwt jwt, UUID caller) {
        try {
            VerifiedEmail answer = verification.verify(jwt.getTokenValue(), caller);
            return answer != null && caller.equals(answer.userId()) ? EmailRules.normalizeOrNull(answer.email()) : null;
        } catch (EmailVerificationException | VerificationThrottledException e) {
            return null;
        }
    }
}
