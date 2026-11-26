package com.tripsync.invitation;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * Explicit SQL over trip_invitations (public only so that the offline context test can mock it; not a JpaRepository: there is no findById(id)). EVERY statement is
 * scoped by trip_id, and by id as well wherever an id is given, so an invitation of another trip is never
 * reachable through a trip the caller owns. All statements run in the caller's transaction (the
 * JpaTransactionManager shares its connection with JdbcClient); the write methods need the trip row lock
 * ({@code TripOwnership#lockAsOwner}) taken first (lock order: trip row, invitation rows), which is what makes
 * the counts below exact.
 *
 * <p>All time arithmetic uses the DATABASE clock ({@code clock_timestamp()}: the wall clock, not the
 * transaction start), so application servers' clocks never matter. The effective status is derived in the
 * same statement from ONE clock reading per statement (the {@code c.ts} subquery, which PostgreSQL cannot
 * flatten because of the volatile function): a stored PENDING row with expires_at <= c.ts is EXPIRED.
 * Invitee emails are only ever bound as parameters (never concatenated, never logged).
 */
@Repository
public class InvitationRepository {

    private static final String COLUMNS = """
            i.id, i.trip_id, i.invitee_email, i.invitee_user_id,
            (SELECT iu.username FROM users iu WHERE iu.id = i.invitee_user_id) AS invitee_username,
            i.status AS stored_status,
            CASE WHEN i.status = 'PENDING' AND i.expires_at <= c.ts THEN 'EXPIRED' ELSE i.status END AS status,
            i.created_at, i.last_sent_at, i.expires_at
            """;

    private static final String FROM = """
            FROM trip_invitations i CROSS JOIN (SELECT clock_timestamp() AS ts OFFSET 0) c
            """;

    /**
     * An invitation (alias i) that existed when the account {@code :userId} last left or was removed from its
     * trip. For that account (and only for it): while PENDING it counts as REVOKED, and whatever its status it no
     * longer shows anything about the trip.
     */
    private static final String VOIDED_BY_DEPARTURE = "EXISTS (SELECT 1 FROM trip_departures d "
            + "WHERE d.trip_id = i.trip_id AND d.user_id = :userId AND i.created_at <= d.departed_at)";

    /** The invitee's view: whitelisted columns only (no trip id/description/owner, no inviter id/email). */
    private static final String INVITEE_SELECT = """
            SELECT i.id,
                CASE WHEN i.status = 'PENDING' AND\s""" + VOIDED_BY_DEPARTURE + """
             THEN 'REVOKED'
                    WHEN i.status = 'PENDING' AND i.expires_at <= c.ts THEN 'EXPIRED' ELSE i.status END AS status,
                i.created_at, i.expires_at, t.name AS trip_name, t.destination_city, t.destination_country,
                t.start_date, t.end_date, u.display_name AS inviter_name, """ + VOIDED_BY_DEPARTURE + """
             AS departed
            FROM trip_invitations i CROSS JOIN (SELECT clock_timestamp() AS ts OFFSET 0) c
            JOIN trips t ON t.id = i.trip_id
            JOIN users u ON u.id = i.invited_by
            """;

    private final JdbcClient jdbc;

    InvitationRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Stores EXPIRED (responded_at = expires_at) on the trip's PENDING invitations that have expired, which
     * frees their slot in the unique index. Under the trip lock only.
     */
    int expireDue(UUID tripId) {
        return jdbc.sql("""
                UPDATE trip_invitations SET status = 'EXPIRED', responded_at = expires_at
                WHERE trip_id = :tripId AND status = 'PENDING' AND expires_at <= clock_timestamp()
                """).param("tripId", tripId).update();
    }

    boolean pendingExists(UUID tripId, String email) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM trip_invitations WHERE trip_id = :tripId "
                + "AND invitee_email = :email AND status = 'PENDING')")
                .param("tripId", tripId).param("email", email).query(Boolean.class).single();
    }

    /** Like {@link #pendingExists}, for a user-bound invitation. */
    boolean pendingExistsForUser(UUID tripId, UUID inviteeUserId) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM trip_invitations WHERE trip_id = :tripId "
                + "AND invitee_user_id = :inviteeUserId AND status = 'PENDING')")
                .param("tripId", tripId).param("inviteeUserId", inviteeUserId).query(Boolean.class).single();
    }

    /**
     * The id of the user holding exactly this username (equality on the unique column: no prefix, pattern or
     * case-insensitive match), for the invitation by username and nothing else. Reads only the id.
     *
     * @param canonicalUsername an already canonical username
     */
    Optional<UUID> findUserIdByUsername(String canonicalUsername) {
        return jdbc.sql("SELECT id FROM users WHERE username = :username")
                .param("username", canonicalUsername).query(UUID.class).optional();
    }

    /** PENDING rows of the trip; call {@link #expireDue} first so none of them is expired. */
    int countPending(UUID tripId) {
        return jdbc.sql("SELECT count(*) FROM trip_invitations WHERE trip_id = :tripId AND status = 'PENDING'")
                .param("tripId", tripId).query(Integer.class).single();
    }

    /**
     * Send events of the trip (CREATE and RESEND, whatever the invitation's status now is) within the last hour:
     * a TRUE rolling-hour count over trip_invitation_sends, so a resend counts as a send of its own and the send
     * it repeats stays in the window until its own hour is over. Under the trip lock.
     */
    int countSentLastHour(UUID tripId) {
        return jdbc.sql("SELECT count(*) FROM trip_invitation_sends WHERE trip_id = :tripId "
                + "AND sent_at > clock_timestamp() - interval '1 hour'")
                .param("tripId", tripId).query(Integer.class).single();
    }

    /**
     * Seconds (rounded up) until the {@code skip + 1}-th oldest send of the last hour leaves the window, i.e.
     * until the caller is under the limit again when {@code skip = count - limit} (that send leaving leaves
     * {@code limit - 1} sends). Database clock; at least 1.
     */
    long secondsUntilSendSlotFrees(UUID tripId, int skip) {
        return jdbc.sql("""
                SELECT CAST(CEIL(EXTRACT(EPOCH FROM (sent_at + interval '1 hour' - clock_timestamp()))) AS bigint)
                FROM trip_invitation_sends
                WHERE trip_id = :tripId AND sent_at > clock_timestamp() - interval '1 hour'
                ORDER BY sent_at OFFSET :skip LIMIT 1
                """).param("tripId", tripId).param("skip", Math.max(0, skip))
                .query(Long.class).optional().map(s -> Math.max(1, s)).orElse(1L);
    }

    /**
     * Inserts a PENDING invitation: created_at = last_sent_at = one clock reading, expires_at = that + TTL,
     * invited_by as given (always the authenticated owner), and, in the SAME statement, its CREATE send event
     * (sent_at = created_at). The conflict clause makes a duplicate PENDING (trip, email) a no-op (defence in
     * depth behind the checks under the trip lock) and then no send event is written either.
     *
     * @return the new row, or empty if a PENDING one for the same trip and email already exists
     */
    Optional<Invitation> insertPending(UUID tripId, String email, UUID invitedBy) {
        UUID id = jdbc.sql("""
                WITH t AS (SELECT clock_timestamp() AS ts),
                ins AS (
                    INSERT INTO trip_invitations (trip_id, invitee_email, invited_by, status, created_at, last_sent_at, expires_at)
                    SELECT :tripId, :email, :invitedBy, 'PENDING', t.ts, t.ts, t.ts + make_interval(days => :ttlDays) FROM t
                    ON CONFLICT (trip_id, invitee_email) WHERE status = 'PENDING' DO NOTHING
                    RETURNING id, created_at
                )
                INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind)
                SELECT :tripId, ins.id, ins.created_at, 'CREATE' FROM ins
                RETURNING invitation_id
                """).param("tripId", tripId).param("email", email).param("invitedBy", invitedBy)
                .param("ttlDays", InvitationLimits.TTL_DAYS).query(UUID.class).optional().orElse(null);
        return id == null ? Optional.empty() : find(tripId, id);
    }

    /**
     * {@link #insertPending} for a user-bound invitation: only invitee_user_id is stored (no email, no username).
     * The conflict clause infers trip_invitations_one_pending_user_idx and nothing else, so any other violation
     * still fails.
     *
     * @return the new row, or empty if a PENDING one for the same trip and user already exists
     */
    Optional<Invitation> insertPendingForUser(UUID tripId, UUID inviteeUserId, UUID invitedBy) {
        UUID id = jdbc.sql("""
                WITH t AS (SELECT clock_timestamp() AS ts),
                ins AS (
                    INSERT INTO trip_invitations (trip_id, invitee_user_id, invited_by, status, created_at, last_sent_at, expires_at)
                    SELECT :tripId, :inviteeUserId, :invitedBy, 'PENDING', t.ts, t.ts, t.ts + make_interval(days => :ttlDays) FROM t
                    ON CONFLICT (trip_id, invitee_user_id) WHERE status = 'PENDING' AND invitee_user_id IS NOT NULL DO NOTHING
                    RETURNING id, created_at
                )
                INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind)
                SELECT :tripId, ins.id, ins.created_at, 'CREATE' FROM ins
                RETURNING invitation_id
                """).param("tripId", tripId).param("inviteeUserId", inviteeUserId).param("invitedBy", invitedBy)
                .param("ttlDays", InvitationLimits.TTL_DAYS).query(UUID.class).optional().orElse(null);
        return id == null ? Optional.empty() : find(tripId, id);
    }

    /**
     * Whole seconds (rounded up) that must still pass before the invitation may be sent again, from its
     * last_sent_at and the database clock; 0 when the cooldown is over (exactly {@link InvitationLimits#RESEND_COOLDOWN_SECONDS}
     * seconds after the last send is already allowed). Scoped by (trip, id); empty for another trip's id.
     */
    Optional<Long> resendCooldownRemainingSeconds(UUID tripId, UUID id) {
        return jdbc.sql("""
                SELECT GREATEST(0, CAST(CEIL(EXTRACT(EPOCH FROM
                    (last_sent_at + make_interval(secs => :cooldown) - clock_timestamp()))) AS bigint))
                FROM trip_invitations WHERE id = :id AND trip_id = :tripId
                """).param("cooldown", (double) InvitationLimits.RESEND_COOLDOWN_SECONDS)
                .param("id", id).param("tripId", tripId).query(Long.class).optional();
    }

    /**
     * Records an accepted resend: last_sent_at := GREATEST(clock_timestamp(), last_sent_at) and a RESEND send
     * event with that same instant, in ONE statement. expires_at is NEVER touched. The WHERE re-checks
     * PENDING and {@code expires_at > the new last_sent_at}, so the V4 CHECK (expires_at > last_sent_at) can
     * never be violated: a row that expired in the meantime simply matches nothing.
     *
     * @return 1, or 0 when the invitation is not an open, unexpired invitation of this trip
     */
    int recordResend(UUID tripId, UUID id) {
        return jdbc.sql("""
                WITH t AS (SELECT clock_timestamp() AS ts),
                upd AS (
                    UPDATE trip_invitations i SET last_sent_at = GREATEST(t.ts, i.last_sent_at)
                    FROM t
                    WHERE i.id = :id AND i.trip_id = :tripId AND i.status = 'PENDING'
                        AND i.expires_at > GREATEST(t.ts, i.last_sent_at)
                    RETURNING i.id, i.trip_id, i.last_sent_at
                )
                INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind)
                SELECT upd.trip_id, upd.id, upd.last_sent_at, 'RESEND' FROM upd
                """).param("id", id).param("tripId", tripId).update();
    }

    Optional<Invitation> find(UUID tripId, UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + FROM + "WHERE i.trip_id = :tripId AND i.id = :id")
                .param("tripId", tripId).param("id", id).query(InvitationRepository::map).optional();
    }

    /**
     * Newest first (created_at, then id: a total order), at most {@link InvitationLimits#LIST_LIMIT}.
     *
     * @param pendingOnly only invitations that are PENDING and not expired (as of this statement)
     */
    List<Invitation> list(UUID tripId, boolean pendingOnly) {
        return jdbc.sql("SELECT " + COLUMNS + FROM + "WHERE i.trip_id = :tripId"
                + (pendingOnly ? " AND i.status = 'PENDING' AND i.expires_at > c.ts" : "")
                + " ORDER BY i.created_at DESC, i.id LIMIT " + InvitationLimits.LIST_LIMIT)
                .param("tripId", tripId).query(InvitationRepository::map).list();
    }

    /**
     * PENDING and not expired -> REVOKED. responded_at = GREATEST(clock_timestamp(), created_at): the wall
     * clock (not now(), the transaction start) so it can never precede created_at even when both happen in
     * one transaction, and GREATEST so a clock step backwards cannot violate the CHECK.
     *
     * @return 1, or 0 when the invitation does not exist in this trip or is not an open invitation
     */
    int revoke(UUID tripId, UUID id) {
        return jdbc.sql("""
                UPDATE trip_invitations SET status = 'REVOKED', responded_at = GREATEST(clock_timestamp(), created_at)
                WHERE id = :id AND trip_id = :tripId AND status = 'PENDING' AND expires_at > clock_timestamp()
                """).param("id", id).param("tripId", tripId).update();
    }

    // ---- invitee side: authorization is "invitee_email = :email OR invitee_user_id = :userId" (the Supabase-verified, normalized email, or the authenticated immutable user id) in
    // the same statement; the id alone is never a credential.

    /**
     * The caller's PENDING, not expired invitations, newest first (created_at DESC, id), at most {@code limit}
     * (partial indexes: trip_invitations_pending_invitee_idx for the email, trip_invitations_pending_invitee_user_idx for
     * the user id). Joins only the whitelisted trip columns and the inviter's
     * display name. No write.
     */
    List<InviteeInvitation> findPendingFor(String email, UUID userId, int limit) {
        return jdbc.sql(INVITEE_SELECT
                + "WHERE (i.invitee_email = :email OR i.invitee_user_id = :userId) AND i.status = 'PENDING' AND i.expires_at > c.ts "
                + "AND NOT " + VOIDED_BY_DEPARTURE + " "
                + "ORDER BY i.created_at DESC, i.id LIMIT :limit")
                .param("email", email).param("userId", userId).param("limit", limit).query(InvitationRepository::mapInvitee).list();
    }

    /** One invitation of this email or user id in ANY status; empty for an unknown id and for another account's id alike. */
    Optional<InviteeInvitation> findFor(UUID id, String email, UUID userId) {
        return jdbc.sql(INVITEE_SELECT + "WHERE i.id = :id AND (i.invitee_email = :email OR i.invitee_user_id = :userId)")
                .param("id", id).param("email", email).param("userId", userId).query(InvitationRepository::mapInvitee).optional();
    }

    /** Unlocked read of the trip of the caller's invitation (first step of accept/decline: the trip lock comes next). */
    Optional<UUID> findTripId(UUID id, String email, UUID userId) {
        return jdbc.sql("SELECT trip_id FROM trip_invitations WHERE id = :id AND "
                + "(invitee_email = :email OR invitee_user_id = :userId)")
                .param("id", id).param("email", email).param("userId", userId).query(UUID.class).optional();
    }

    /**
     * SELECT ... FOR UPDATE of the caller's invitation, after the trip row lock. Under READ COMMITTED a row
     * changed while waiting is re-evaluated, so the values are those committed before the lock was granted.
     */
    Optional<LockedInvitation> lockFor(UUID id, UUID tripId, String email, UUID userId) {
        return jdbc.sql("SELECT i.id, i.trip_id, CASE WHEN i.status = 'PENDING' AND " + VOIDED_BY_DEPARTURE
                + " THEN 'REVOKED' ELSE i.status END AS status, i.expires_at <= clock_timestamp() AS expired, i.accepted_by "
                + "FROM trip_invitations i WHERE i.id = :id AND i.trip_id = :tripId "
                + "AND (i.invitee_email = :email OR i.invitee_user_id = :userId) FOR UPDATE")
                .param("id", id).param("tripId", tripId).param("email", email).param("userId", userId)
                .query((rs, row) -> new LockedInvitation(rs.getObject("id", UUID.class),
                        rs.getObject("trip_id", UUID.class), InvitationStatus.valueOf(rs.getString("status")),
                        rs.getBoolean("expired"), rs.getObject("accepted_by", UUID.class)))
                .optional();
    }

    /**
     * PENDING and not expired -> ACCEPTED by {@code userId}; responded_at as for revoke. Scoped by id, trip and the
     * invitee (verified email or user id) like the lock that precedes it. @return 1, or 0 if not open.
     */
    int markAccepted(UUID id, UUID tripId, String email, UUID userId) {
        return jdbc.sql("""
                UPDATE trip_invitations SET status = 'ACCEPTED', accepted_by = :userId,
                    responded_at = GREATEST(clock_timestamp(), created_at)
                WHERE id = :id AND trip_id = :tripId AND (invitee_email = :email OR invitee_user_id = :userId)
                    AND status = 'PENDING' AND expires_at > clock_timestamp()
                """).param("id", id).param("tripId", tripId).param("email", email).param("userId", userId).update();
    }

    /** PENDING and not expired -> DECLINED; scoped as {@link #markAccepted}. @return 1, or 0 if not open. */
    int markDeclined(UUID id, UUID tripId, String email, UUID userId) {
        return jdbc.sql("""
                UPDATE trip_invitations SET status = 'DECLINED', responded_at = GREATEST(clock_timestamp(), created_at)
                WHERE id = :id AND trip_id = :tripId AND (invitee_email = :email OR invitee_user_id = :userId)
                    AND status = 'PENDING' AND expires_at > clock_timestamp()
                """).param("id", id).param("tripId", tripId).param("email", email).param("userId", userId).update();
    }

    private static InviteeInvitation mapInvitee(ResultSet rs, int row) throws SQLException {
        InviteeInvitation view = new InviteeInvitation(
                rs.getObject("id", UUID.class),
                InvitationStatus.valueOf(rs.getString("status")),
                rs.getObject("created_at", OffsetDateTime.class).toInstant(),
                rs.getObject("expires_at", OffsetDateTime.class).toInstant(),
                rs.getString("trip_name"),
                rs.getString("destination_city"),
                rs.getString("destination_country"),
                rs.getObject("start_date", java.time.LocalDate.class),
                rs.getObject("end_date", java.time.LocalDate.class),
                rs.getString("inviter_name"));
        // A departed member must not read the trip's current details through an old invitation.
        return rs.getBoolean("departed") ? view.withoutPrivateDetails() : view;
    }

    /**
     * Revokes the open invitations of this trip that are certainly the account's: bound to its user id, or to its
     * verified email (never users.email, never a username). Run under the trip lock, in the transaction that
     * accepted another one (after {@link #markAccepted}: the accepted row is no longer PENDING, so it is not
     * matched) or that removed the member. Rows already past expiry cannot be accepted and are left to the lazy
     * EXPIRED flip. No send event.
     *
     * @param email the verified email, or null to match by user id only
     * @return how many were revoked
     */
    int revokeOtherPendingFor(UUID tripId, String email, UUID userId) {
        return jdbc.sql("""
                UPDATE trip_invitations SET status = 'REVOKED', responded_at = GREATEST(clock_timestamp(), created_at)
                WHERE trip_id = :tripId AND (invitee_email = :email OR invitee_user_id = :userId)
                    AND status = 'PENDING' AND expires_at > clock_timestamp()
                """).param("tripId", tripId).param("email", email).param("userId", userId).update();
    }

    /** Remembers (or moves forward) when this account last departed from the trip. Under the trip lock. */
    void recordDeparture(UUID tripId, UUID userId) {
        jdbc.sql("""
                INSERT INTO trip_departures (trip_id, user_id, departed_at) VALUES (:tripId, :userId, clock_timestamp())
                ON CONFLICT (trip_id, user_id)
                DO UPDATE SET departed_at = GREATEST(trip_departures.departed_at, EXCLUDED.departed_at)
                """).param("tripId", tripId).param("userId", userId).update();
    }

    private static Invitation map(ResultSet rs, int row) throws SQLException {
        return new Invitation(
                rs.getObject("id", UUID.class),
                rs.getObject("trip_id", UUID.class),
                rs.getString("invitee_email"),
                rs.getObject("invitee_user_id", UUID.class),
                rs.getString("invitee_username"),
                InvitationStatus.valueOf(rs.getString("status")),
                InvitationStatus.valueOf(rs.getString("stored_status")),
                rs.getObject("created_at", OffsetDateTime.class).toInstant(),
                rs.getObject("last_sent_at", OffsetDateTime.class).toInstant(),
                rs.getObject("expires_at", OffsetDateTime.class).toInstant());
    }
}
