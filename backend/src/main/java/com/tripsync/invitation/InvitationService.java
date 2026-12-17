package com.tripsync.invitation;

import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripOwnership;
import com.tripsync.trip.TripService;
import com.tripsync.user.UsernameThrottle;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * Owner-managed invitations (phase 4.3B-1). Every operation is OWNER only and decides authorization FIRST,
 * before anything about the request body or query is examined (a non-owner never learns validation
 * details): a non-member (or a missing trip) gets the 404 of a missing trip and takes no lock, a plain
 * MEMBER gets 403. The caller is always the JWT subject; nothing identity-like is read from the body.
 *
 * <p>No ensureProvisioned: the caller is the trip's OWNER, so a users row exists (trip_members references
 * users); provisioning here would only create rows for strangers probing trip ids.
 *
 * <p>Writes run in ONE transaction (READ COMMITTED, TransactionTemplate) that takes the TRIP ROW lock
 * first, re-checks the owner role under it, then touches invitation rows (lock order: trip row, invitation
 * rows, member rows). Writers of one trip's invitations are thereby serialised, which makes the counts
 * (pending cap, hourly cap, member cap) and the duplicate check exact without table locks, and a concurrent
 * trip DELETE either runs entirely before (404) or after (cascade) them. Authorization re-read under the
 * lock covers a trip deleted while waiting (404).
 *
 * <p>Create (by email or by username), in this order (the first failing rule answers):
 * <ol>
 *   <li>not a member 404, plain member 403 (no lock);</li>
 *   <li>body shape (exactly one of email / username) and email validation 400 (no lock, no write);</li>
 *   <li>username only, still without a lock: the {@link UsernameThrottle} (429 {@code username_throttled}; every
 *       attempt that gets here counts, valid or not), the username rules (400), then the exact lookup (404
 *       {@code user_not_found}). From here on the invitee is that immutable user id: the username is not used
 *       again and never stored, so a later rename or reuse of the name changes nothing;</li>
 *   <li>lock the trip row, re-check OWNER (404/403);</li>
 *   <li>lazily store EXPIRED on this trip's PENDING invitations past expiry (frees their unique slot);</li>
 *   <li>409 {@code already_member}: the email / user is a current member of this trip (so inviting oneself);</li>
 *   <li>409 {@code already_pending}: a PENDING invitation for this email / this user exists;</li>
 *   <li>409 {@code trip_full}: the trip has {@link InvitationLimits#MAX_MEMBERS} members (pending invitations
 *       reserve no seat; accepting re-checks under the same lock in 4.3B-2);</li>
 *   <li>429 {@code pending_limit_reached}: {@link InvitationLimits#MAX_PENDING} pending invitations;</li>
 *   <li>429 {@code hourly_limit_reached}: {@link InvitationLimits#MAX_SENDS_PER_HOUR} send EVENTS (creations
 *       and accepted resends, any invitation status) within the last rolling hour, with Retry-After;</li>
 *   <li>INSERT (the conflict clause turns a lost duplicate race into {@code already_pending}).</li>
 * </ol>
 * State conflicts (409) deliberately precede limits (429): "this is a duplicate" is more useful than "you
 * are over a limit". Both invitee kinds share every limit; each creation records one CREATE send event, which
 * means "an invitation was created", not that anything was delivered.
 *
 * <p>Privacy. Whether an EMAIL has an account never changes the outcome (same 201); the only email knowledge
 * that path gives away is that a guessed address IS a member of the owner's own trip, which the owner can
 * already see by name. No member email is ever returned. The USERNAME path necessarily says whether a username
 * exists; it is open only to a trip owner and throttled. It returns no email and no user id.
 *
 * <p>Known limitation: the two kinds are not de-duplicated against each other, so one person can hold a
 * pending email invitation and a pending user invitation of the same trip. users.email may be stale, so it is
 * not used to guess that they are the same person. Accepting either one revokes the other
 * ({@link InviteeInvitationService}), where the account is known for certain.
 *
 * <p>Resend ({@link #resend}) follows the same authorization, lock order and rules; see there. Lock order of
 * every write: trip row, invitation row, send-event rows (insert only), so create, resend, revoke, accept and
 * decline of one trip are serialised by the trip lock and cannot deadlock one another.
 *
 * <p>Email (phase 13): the notification intent is written to the outbox INSIDE the same transaction as the invitation
 * and its send event ({@link InvitationEmailQueue}), so it is atomic with them and never makes the write fail for provider
 * reasons; a worker delivers it later. Both invitee kinds can be resent (a user-bound invitation is emailed to the
 * invited account's own address, resolved by the worker, never exposed here).
 *
 * <p>Email (phase 13): the notification intent is written to the outbox INSIDE the same transaction as the invitation
 * and its send event ({@link InvitationEmailQueue}), so it is atomic with them and never makes the write fail for provider
 * reasons; a worker delivers it later. Both invitee kinds can be resent (a user-bound invitation is emailed to the
 * invited account's own address, resolved by the worker, never exposed here).
 *
 * <p>The notifier is called after the transaction committed; its failure is logged (class name only) and
 * swallowed. A failed write (rollback) never notifies.
 */
@Service
public class InvitationService {

    private static final Logger log = LoggerFactory.getLogger(InvitationService.class);

    private final InvitationRepository invitations;
    private final TripOwnership trips;
    private final TransactionTemplate transaction;
    private final InvitationNotifier notifier;
    private final JsonMapper json;
    private final UsernameThrottle usernameThrottle;
    private final TripChanges changes;
    private final InvitationEmailQueue emailQueue;

    InvitationService(InvitationRepository invitations, TripOwnership trips, TransactionTemplate transaction,
            InvitationNotifier notifier, JsonMapper json, UsernameThrottle usernameThrottle,
            TripChanges changes, InvitationEmailQueue emailQueue) {
        this.invitations = invitations;
        this.trips = trips;
        this.transaction = transaction;
        this.notifier = notifier;
        this.json = json;
        this.usernameThrottle = usernameThrottle;
        this.changes = changes;
        this.emailQueue = emailQueue;
    }

    /**
     * @param body the raw request body (parsed here, after authorization)
     * @throws InvitationValidationException 400
     * @throws com.tripsync.user.UsernameThrottledException 429 username_throttled
     * @throws InviteeNotFoundException 404 user_not_found
     * @throws InvitationConflictException 409 already_member / already_pending / trip_full
     * @throws InvitationLimitException 429 pending_limit_reached / hourly_limit_reached
     */
    Invitation create(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        trips.requireOwner(caller, tripId);
        InvitationRequest request = InvitationRequest.parse(json, body);

        Invitation created = request.username() == null
                ? createForEmail(caller, tripId, request.email())
                : createForUser(caller, tripId, resolveInvitee(caller, request));

        notifyCreated(created);
        return created;
    }

    /** Throttle, rules, exact lookup: outside the transaction, so no lock is held while resolving. */
    private UUID resolveInvitee(UUID caller, InvitationRequest request) {
        usernameThrottle.acquire(caller);
        return invitations.findUserIdByUsername(request.canonicalUsername()).orElseThrow(InviteeNotFoundException::new);
    }

    private Invitation createForEmail(UUID caller, UUID tripId, String email) {
        return createPending(caller, tripId,
                () -> trips.hasMemberWithEmail(tripId, email),
                () -> invitations.pendingExists(tripId, email),
                InvitationConflictException::alreadyPending,
                () -> invitations.insertPending(tripId, email, caller));
    }

    private Invitation createForUser(UUID caller, UUID tripId, UUID invitee) {
        return createPending(caller, tripId,
                () -> trips.hasMember(tripId, invitee),
                () -> invitations.pendingExistsForUser(tripId, invitee),
                InvitationConflictException::userAlreadyPending,
                () -> invitations.insertPendingForUser(tripId, invitee, caller));
    }

    /** The locked write, one for both invitee kinds so that no limit can apply to only one of them. */
    private Invitation createPending(UUID caller, UUID tripId, BooleanSupplier isMember, BooleanSupplier isPending,
            Supplier<InvitationConflictException> duplicate, Supplier<Optional<Invitation>> insert) {
        return transaction.execute(status -> {
            trips.lockAsOwner(caller, tripId);
            invitations.expireDue(tripId);
            if (isMember.getAsBoolean()) {
                throw InvitationConflictException.alreadyMember();
            }
            if (isPending.getAsBoolean()) {
                throw duplicate.get();
            }
            if (trips.memberCount(tripId) >= InvitationLimits.MAX_MEMBERS) {
                throw InvitationConflictException.tripFull();
            }
            if (invitations.countPending(tripId) >= InvitationLimits.MAX_PENDING) {
                throw InvitationLimitException.pendingLimit();
            }
            int sent = invitations.countSentLastHour(tripId);
            if (sent >= InvitationLimits.MAX_SENDS_PER_HOUR) {
                throw InvitationLimitException.hourlyLimit(
                        invitations.secondsUntilSendSlotFrees(tripId, sent - InvitationLimits.MAX_SENDS_PER_HOUR));
            }
            Invitation inserted = insert.get().orElseThrow(duplicate);
            emailQueue.enqueue(inserted.id()); // the notification intent commits (or rolls back) with the invitation
            changes.changed(tripId, TripArea.MEMBERS);
            return inserted;
        });
    }

    /**
     * Newest first, at most {@link InvitationLimits#LIST_LIMIT}. No lock, no write. The status filter is
     * validated after authorization. The role is checked again after the read: ownership can be transferred in
     * between, and the former owner must not receive what the new one has added since.
     *
     * @param status {@code null} or "PENDING": pending and not expired; "ALL": every invitation, with the
     *     effective status (a PENDING row past its expiry appears as EXPIRED without being written)
     */
    List<Invitation> list(Jwt jwt, UUID tripId, String status) {
        UUID caller = TripService.subject(jwt);
        trips.requireOwner(caller, tripId);
        boolean pendingOnly;
        if (status == null || status.equals("PENDING")) {
            pendingOnly = true;
        } else if (status.equals("ALL")) {
            pendingOnly = false;
        } else {
            throw InvitationValidationException.field("status", "must be PENDING or ALL");
        }
        List<Invitation> found = invitations.list(tripId, pendingOnly);
        trips.requireOwner(caller, tripId);
        return found;
    }

    /**
     * Revokes a pending invitation. Same authorization as create, then in one transaction: trip row lock,
     * owner re-check, one UPDATE scoped by (trip, id) that only matches an open, unexpired invitation.
     * When it matches nothing, the row is looked up by (trip, id): missing or of another trip 404; already
     * REVOKED 204 (idempotent); ACCEPTED, DECLINED, EXPIRED, and PENDING-but-past-expiry (effectively
     * expired) 409 {@code invitation_not_pending}. Nothing about trip membership changes. Revoking an
     * effectively expired row writes nothing; EXPIRED is stored by the next create.
     */
    void revoke(Jwt jwt, UUID tripId, UUID invitationId) {
        UUID caller = TripService.subject(jwt);
        trips.requireOwner(caller, tripId);
        transaction.executeWithoutResult(status -> {
            trips.lockAsOwner(caller, tripId);
            if (invitations.revoke(tripId, invitationId) == 1) {
                changes.changed(tripId, TripArea.MEMBERS);
                return;
            }
            Invitation existing = invitations.find(tripId, invitationId).orElseThrow(InvitationNotFoundException::new);
            if (existing.storedStatus() != InvitationStatus.REVOKED) {
                throw InvitationConflictException.notPending();
            }
        });
    }

    /**
     * Resends a PENDING, unexpired invitation of the trip. This RECORDS the logical send (a RESEND send event and
     * a new last_sent_at), queues the email notification in the same transaction and notifies the
     * {@link InvitationNotifier}. Queued is not delivered. It never extends expires_at. Order (the first failing rule answers), after the same
     * unlocked owner check and trip-row lock + owner re-check as create/revoke:
     * <ol>
     *   <li>the invitation is loaded by (trip, id) only: missing or of another trip 404 "Invitation not found.";</li>
     *   <li>effective status not PENDING (REVOKED, ACCEPTED, DECLINED, EXPIRED, or PENDING past expiry) 409
     *       {@code invitation_not_pending}, nothing written (not even the lazy EXPIRED flip);</li>
     *   <li>429 {@code resend_cooldown} while less than {@link InvitationLimits#RESEND_COOLDOWN_SECONDS} seconds
     *       passed since last_sent_at (exactly 60 s is allowed), Retry-After = seconds left, DB clock;</li>
     *   <li>429 {@code hourly_limit_reached} when the trip already has {@link InvitationLimits#MAX_SENDS_PER_HOUR}
     *       send events in the last hour (the resend itself is one more), Retry-After from the actual next eligible
     *       instant, same calculation as create;</li>
     *   <li>one statement: last_sent_at := GREATEST(clock, last_sent_at) and the RESEND event.</li>
     * </ol>
     * Rejected attempts write nothing. 409 for terminal states is the owner-side convention shared with revoke
     * (410 is reserved for the invitee side).
     */
    Invitation resend(Jwt jwt, UUID tripId, UUID invitationId) {
        UUID caller = TripService.subject(jwt);
        trips.requireOwner(caller, tripId);
        Invitation resent = transaction.execute(status -> {
            trips.lockAsOwner(caller, tripId);
            Invitation existing = invitations.find(tripId, invitationId).orElseThrow(InvitationNotFoundException::new);
            if (existing.status() != InvitationStatus.PENDING) {
                throw InvitationConflictException.notPending();
            }
            long cooldown = invitations.resendCooldownRemainingSeconds(tripId, invitationId)
                    .orElseThrow(InvitationNotFoundException::new);
            if (cooldown > 0) {
                throw InvitationLimitException.resendCooldown(cooldown);
            }
            int sent = invitations.countSentLastHour(tripId);
            if (sent >= InvitationLimits.MAX_SENDS_PER_HOUR) {
                throw InvitationLimitException.hourlyLimit(
                        invitations.secondsUntilSendSlotFrees(tripId, sent - InvitationLimits.MAX_SENDS_PER_HOUR));
            }
            if (invitations.recordResend(tripId, invitationId) != 1) {
                throw InvitationConflictException.notPending(); // expired between the check and the write
            }
            emailQueue.enqueue(invitationId);
            changes.changed(tripId, TripArea.MEMBERS);
            return invitations.find(tripId, invitationId).orElseThrow(InvitationNotFoundException::new);
        });

        notifyResent(resent);
        return resent;
    }

    private void notifyResent(Invitation resent) {
        try {
            notifier.onInvitationResent(new InvitationNotification(resent.id(), resent.tripId()));
        } catch (RuntimeException e) {
            log.warn("Invitation notifier failed: {}", e.getClass().getName());
        }
    }

    private void notifyCreated(Invitation created) {
        try {
            notifier.onInvitationCreated(new InvitationNotification(created.id(), created.tripId()));
        } catch (RuntimeException e) {
            // Never the message (it could contain anything) and never the invitee: class name only.
            log.warn("Invitation notifier failed: {}", e.getClass().getName());
        }
    }
}
