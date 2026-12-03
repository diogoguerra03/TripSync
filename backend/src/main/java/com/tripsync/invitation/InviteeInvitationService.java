package com.tripsync.invitation;

import com.tripsync.auth.EmailRules;
import com.tripsync.auth.EmailVerification;
import com.tripsync.auth.EmailVerificationException;
import com.tripsync.auth.VerifiedEmail;
import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripJoiner;
import com.tripsync.trip.TripRole;
import com.tripsync.trip.TripService;
import com.tripsync.user.UserProvisioner;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Invitee side of invitations (phase 4.3B-2): list, preview, accept, decline.
 *
 * <h2>Who is the caller</h2>
 * The caller's id is the JWT subject; the caller's EMAIL is the one Supabase Auth itself reports as confirmed
 * ({@link EmailVerification}), never the JWT {@code email} claim, never {@code users.email}, never anything
 * the client sent. Authorization is decided in SQL by {@code invitee_email = :verifiedEmail OR invitee_user_id = :userId}
 * (B3: an invitation is bound to an email or to an immutable user id, never to a username); the invitation id
 * is never a credential. An id that does not exist and the id of somebody else's invitation produce the very
 * same 404 ("Invitation not found.").
 *
 * <h2>Order of work (every endpoint)</h2>
 * <ol>
 *   <li>subject from the JWT (BadCredentials -> 401);</li>
 *   <li>{@code EmailVerification.verify} (network call) with NO transaction, connection or lock held: this
 *       service is deliberately not {@code @Transactional}; transactions are opened with a
 *       {@link TransactionTemplate} afterwards. Failures: UNAUTHENTICATED 401, NOT_VERIFIED 403,
 *       UNAVAILABLE 503, BAD_RESPONSE 502; nothing about invitations is read before this succeeds, so an
 *       unverified claimant learns nothing. Nothing is cached;</li>
 *   <li>accept only: {@code UserProvisioner.ensureProvisioned} (own short transaction, outside ours; the
 *       member row references users);</li>
 *   <li>the database work.</li>
 * </ol>
 *
 * <h2>Accept / decline: one transaction (READ COMMITTED), lock order trip row, invitation row, member rows</h2>
 * (A successful accept then updates the account's other invitation rows; every writer of invitations holds the
 * trip lock, so that cannot deadlock.)
 * (a) unlocked read of the trip id by (id, verified email or user id), none: 404; (b) lock the trip row (gone: the same
 * 404, never "Trip not found."); (c) lock the invitation row by (id, trip, email or user id) and read it again under the
 * lock (none: 404); (d) decide on the EFFECTIVE status (PENDING past expires_at is EXPIRED):
 *
 * <pre>
 * state under the lock            accept                                     decline
 * PENDING, not expired            join the trip, mark ACCEPTED -> 200        mark DECLINED -> 204
 * PENDING but past expires_at     410 invitation_expired                     410 invitation_expired
 * EXPIRED                         410 invitation_expired                     410 invitation_expired
 * REVOKED                         410 invitation_revoked                     410 invitation_revoked
 * DECLINED                        410 invitation_declined                    204 (idempotent)
 * ACCEPTED by the caller,         200 {tripId, real role}, no write          410 invitation_already_used
 *   still a member
 * ACCEPTED by the caller,         410 invitation_already_used (the           410 invitation_already_used
 *   no longer a member            membership is NOT recreated)
 * ACCEPTED by another account     410 invitation_already_used                410 invitation_already_used
 *   (email changed hands)
 * accept only, PENDING: trip has 50 members and the caller is not one: 409 trip_full, invitation stays PENDING
 * accept only, PENDING: caller already is a member (any role): the invitation is consumed (ACCEPTED), 200 with
 *   the REAL role, no second member row
 * every successful accept of a PENDING one (new or existing member) also REVOKES, in the same transaction, the
 *   trip's other open invitations of this account (invitee_user_id = caller OR invitee_email = verified email);
 *   no send event, no notification. Decline and the idempotent replay close nothing else
 * </pre>
 * 410 Gone is the single scheme for "this invitation can no longer be used"; 409 is for trip_full and
 * invitation_state_changed (the row changed between the lock and the write, or a constraint/lock failure was
 * mapped; nothing was applied, retry).
 *
 * <p>Expiry flip decision: a PENDING-but-expired invitation is answered 410 WITHOUT writing EXPIRED. The
 * transaction would have to commit just to store a status the reads already derive; the next owner write on the
 * trip stores it lazily (as before). Reads and failed attempts therefore never write.
 *
 * <p>Concurrency: owner create/revoke, accept and decline of one trip all take the trip row lock first, so
 * they are serialised per trip; the member cap is counted and inserted in one statement under that lock;
 * leave/remove take the same lock (phase 4.3E). Everything that can race resolves to exactly one winner.
 *
 * <p>Departed members: an invitation that already existed when the caller left or was removed from its trip is
 * REVOKED for them (derived from trip_departures: hidden from the list, preview without private details,
 * accept/decline 410 invitation_revoked, nothing written). A newer invitation works.
 *
 * <p>Throttling: {@code verification} is the throttled decorator ({@code ThrottledEmailVerification}), so every
 * call above is subject to the per-user and global limits BEFORE the outbound call and before any database work;
 * a local rejection is 429 verification_throttled (see {@code EmailVerificationThrottle}).
 *
 * <p>users.email may temporarily diverge from the verified Supabase email after an email change:
 * {@code ensureProvisioned} (accept) copies the JWT {@code email} claim, which stays stale until the token is
 * refreshed. users.email is NEVER used to authorize an invitee operation (the verified email above is), but the
 * owner-side already_member check reads users.email and can briefly misjudge until the user's next
 * fresh-token request. Provisioning is deliberately not redesigned here.
 *
 * <p>Preview of a REVOKED invitation: {@link #get} returns only id, status, createdAt and expiresAt; the trip
 * and inviter details are stripped (see {@link InviteeInvitationResponse}). Other statuses keep their preview.
 *
 * <p>Logging: nothing here logs emails, tokens or Supabase answers. Commit-time failures are classified by
 * SQLState ({@link DbFailureDiagnostics#isConcurrencyOutcome}): serialization failure, deadlock, lock not
 * available, a foreign key violated by a concurrent delete and a lost unique race become 409
 * invitation_state_changed with ONE WARN line; every other integrity violation (CHECK, NOT NULL, unknown) is a
 * bug, is logged at ERROR and propagates as the generic 500. Both lines carry only the exception class simple
 * name, the SQLState and (when available) the constraint name; never the message, SQL, parameters, ids or the
 * exception object. Under the locks neither should happen, so each occurrence is worth seeing.
 */
@Service
public class InviteeInvitationService {

    private static final Logger log = LoggerFactory.getLogger(InviteeInvitationService.class);

    private final EmailVerification verification;
    private final UserProvisioner provisioner;
    private final InvitationRepository invitations;
    private final TripJoiner trips;
    private final TransactionTemplate transaction;
    private final TripChanges changes;

    InviteeInvitationService(EmailVerification verification, UserProvisioner provisioner,
            InvitationRepository invitations, TripJoiner trips, TransactionTemplate transaction, TripChanges changes) {
        this.verification = verification;
        this.provisioner = provisioner;
        this.invitations = invitations;
        this.trips = trips;
        this.transaction = transaction;
        this.changes = changes;
    }

    /** The authenticated user and the email Supabase confirmed for them. Never printed. */
    private record Caller(UUID id, String email) {
        @Override
        public String toString() {
            return "Caller[REDACTED]";
        }
    }

    /** Steps 1 and 2 of the order above. Must stay free of any database access. */
    private Caller verified(Jwt jwt) {
        UUID id = TripService.subject(jwt);
        VerifiedEmail answer = verification.verify(jwt.getTokenValue(), id);
        String email = answer == null ? null : EmailRules.normalizeOrNull(answer.email());
        if (answer == null || !id.equals(answer.userId())) {
            throw new EmailVerificationException(EmailVerificationException.Reason.BAD_RESPONSE);
        }
        if (email == null) {
            throw new EmailVerificationException(EmailVerificationException.Reason.NOT_VERIFIED);
        }
        return new Caller(id, email);
    }

    /** PENDING, not expired, newest first, at most {@link InvitationLimits#LIST_LIMIT}. No lock, no write. */
    List<InviteeInvitation> list(Jwt jwt) {
        Caller caller = verified(jwt);
        return invitations.findPendingFor(caller.email(), caller.id(), InvitationLimits.LIST_LIMIT);
    }

    /** The caller's invitation in any status (effective status), or 404. No lock, no write. */
    InviteeInvitation get(Jwt jwt, UUID invitationId) {
        Caller caller = verified(jwt);
        InviteeInvitation found = invitations.findFor(invitationId, caller.email(), caller.id())
                .orElseThrow(InvitationNotFoundException::new);
        return found.status() == InvitationStatus.REVOKED ? found.withoutPrivateDetails() : found;
    }

    /** See the class comment for the decision table. */
    AcceptInvitationResponse accept(Jwt jwt, UUID invitationId) {
        Caller caller = verified(jwt);
        provisioner.ensureProvisioned(jwt);
        return inTransaction(() -> doAccept(caller, invitationId));
    }

    /** See the class comment for the decision table. Never touches trip_members, never provisions. */
    void decline(Jwt jwt, UUID invitationId) {
        Caller caller = verified(jwt);
        inTransaction(() -> {
            doDecline(caller, invitationId);
            return null;
        });
    }

    private <T> T inTransaction(java.util.function.Supplier<T> work) {
        try {
            return transaction.execute(status -> work.get());
        } catch (DataIntegrityViolationException | ConcurrencyFailureException e) {
            // Only legitimate concurrency outcomes (40001, 40P01, 55P03, 23503, 23505) become the detail-free 409:
            // nothing was applied (rolled back) and a retry may succeed. Any other failure (23514 CHECK, 23502
            // NOT NULL, unknown) is a server bug: logged at ERROR with class/SQLState/constraint only and
            // rethrown, so the client gets the generic 500. Never the message, SQL or parameters.
            if (DbFailureDiagnostics.isConcurrencyOutcome(e)) {
                log.warn("Invitation transaction failed, answered 409 invitation_state_changed: {}",
                        DbFailureDiagnostics.describe(e));
                throw InvitationConflictException.stateChanged();
            }
            log.error("Invitation transaction failed with an integrity error that is not a concurrency outcome: {}",
                    DbFailureDiagnostics.describe(e));
            throw e;
        }
    }

    /** Steps (a) to (c): the caller's invitation, locked, with the trip row locked first. */
    private LockedInvitation lock(Caller caller, UUID invitationId) {
        UUID tripId = invitations.findTripId(invitationId, caller.email(), caller.id()).orElseThrow(InvitationNotFoundException::new);
        if (!trips.lockTrip(tripId)) {
            throw new InvitationNotFoundException(); // deleted meanwhile: the same answer as for an unknown id
        }
        return invitations.lockFor(invitationId, tripId, caller.email(), caller.id())
                .orElseThrow(InvitationNotFoundException::new);
    }

    private AcceptInvitationResponse doAccept(Caller caller, UUID invitationId) {
        LockedInvitation invitation = lock(caller, invitationId);
        UUID tripId = invitation.tripId();
        switch (invitation.effective()) {
            case EXPIRED -> throw InvitationGoneException.expired();
            case REVOKED -> throw InvitationGoneException.revoked();
            case DECLINED -> throw InvitationGoneException.declined();
            case ACCEPTED -> {
                if (caller.id().equals(invitation.acceptedBy())) {
                    TripRole role = trips.roleOf(tripId, caller.id()).orElseThrow(InvitationGoneException::alreadyUsed);
                    return new AcceptInvitationResponse(tripId, role.name());
                }
                throw InvitationGoneException.alreadyUsed();
            }
            case PENDING -> {
                // continue below
            }
        }
        TripJoiner.JoinResult joined = trips.addMemberIfRoom(tripId, caller.id());
        if (joined == TripJoiner.JoinResult.FULL) {
            throw InvitationConflictException.tripFull();
        }
        if (invitations.markAccepted(invitationId, tripId, caller.email(), caller.id()) != 1) {
            throw InvitationConflictException.stateChanged(); // rolls the member row back
        }
        // One person may hold an email AND a user invitation: a leftover must not undo a later removal.
        invitations.revokeOtherPendingFor(tripId, caller.email(), caller.id());
        // Without a new member only the invitation itself changed.
        changes.changed(tripId, joined == TripJoiner.JoinResult.ADDED
                ? TripArea.membershipAreas() : new TripArea[] {TripArea.MEMBERS});
        TripRole role = joined == TripJoiner.JoinResult.ADDED ? TripRole.MEMBER
                : trips.roleOf(tripId, caller.id()).orElseThrow(InvitationConflictException::stateChanged);
        return new AcceptInvitationResponse(tripId, role.name());
    }

    private void doDecline(Caller caller, UUID invitationId) {
        LockedInvitation invitation = lock(caller, invitationId);
        switch (invitation.effective()) {
            case EXPIRED -> throw InvitationGoneException.expired();
            case REVOKED -> throw InvitationGoneException.revoked();
            case ACCEPTED -> throw InvitationGoneException.alreadyUsed();
            case DECLINED -> {
                // idempotent: the invitation is the caller's by construction of the lookup
            }
            case PENDING -> {
                if (invitations.markDeclined(invitationId, invitation.tripId(), caller.email(), caller.id()) != 1) {
                    throw InvitationConflictException.stateChanged();
                }
                changes.changed(invitation.tripId(), TripArea.MEMBERS);
            }
        }
    }
}
