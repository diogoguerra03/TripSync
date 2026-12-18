package com.tripsync.email;

import com.tripsync.invitation.InvitationEmailQueue;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * Explicit SQL over {@code email_outbox} and {@code email_daily_budget} (see V20). Every method is ONE statement (or
 * one short transaction opened by the caller): nothing here talks to the provider, so no connection or lock is held
 * during an HTTP request.
 *
 * <p>{@link #enqueue} is the only method called from request threads and is meant to run INSIDE the invitation's
 * transaction (it uses the caller's connection), so the notification is queued atomically with the invitation.
 */
public class EmailOutbox implements InvitationEmailQueue {

    /** A claimed row: the worker owns it until {@code claimed_until}. */
    record Claim(UUID id, UUID invitationId, int attempts, OffsetDateTime claimedUntil) {
    }

    private final JdbcClient jdbc;
    private final boolean enabled;

    public EmailOutbox(JdbcClient jdbc, boolean enabled) {
        this.jdbc = jdbc;
        this.enabled = enabled;
    }

    @Override
    public boolean enabled() {
        return enabled;
    }

    /**
     * Queues the notification of the invitation's latest send event (creation or resend). A repeated call for the same
     * send event does nothing (UNIQUE send_id). Does nothing at all while email is disabled, so enabling it later never
     * releases a backlog of old invitations.
     */
    @Override
    public void enqueue(UUID invitationId) {
        if (!enabled) {
            return;
        }
        jdbc.sql("""
                INSERT INTO email_outbox (invitation_id, send_id)
                SELECT s.invitation_id, s.id FROM trip_invitation_sends s
                WHERE s.invitation_id = :invitationId
                ORDER BY s.sent_at DESC, s.kind DESC, s.id LIMIT 1
                ON CONFLICT (send_id) DO NOTHING
                """).param("invitationId", invitationId).update();
    }

    /** Claims up to {@code limit} due rows. {@code FOR UPDATE SKIP LOCKED}: concurrent workers never take the same row. */
    List<Claim> claim(int limit, Duration lease) {
        return jdbc.sql("""
                WITH due AS (
                    SELECT id FROM email_outbox
                    WHERE status = 'PENDING' AND next_attempt_at <= clock_timestamp()
                    ORDER BY next_attempt_at, id LIMIT :limit FOR UPDATE SKIP LOCKED
                )
                UPDATE email_outbox o SET status = 'SENDING', attempts = o.attempts + 1,
                    claimed_until = clock_timestamp() + make_interval(secs => :lease), updated_at = clock_timestamp()
                FROM due WHERE o.id = due.id
                RETURNING o.id, o.invitation_id, o.attempts, o.claimed_until
                """).param("limit", limit).param("lease", (double) lease.toSeconds())
                .query((rs, n) -> new Claim(rs.getObject("id", UUID.class), rs.getObject("invitation_id", UUID.class),
                        rs.getInt("attempts"), rs.getObject("claimed_until", OffsetDateTime.class))).list();
    }

    /**
     * Called by the worker just before it handles a claimed row. The lease is granted to the whole batch when it is
     * claimed, but the rows are handled one after another, so a late row's lease may have lapsed while earlier ones were
     * sent: another instance's {@link #recoverStale} may then have returned it to PENDING and claimed it again. The
     * row is renewed only when it still carries exactly the lease this worker was given (a new claim always has a
     * different one) and nothing was dispatched yet; otherwise it belongs to somebody else and must not be touched.
     * A renewed row has a full lease for itself alone.
     *
     * @return true when this worker still owns the row
     */
    boolean renewClaim(Claim claim, Duration lease) {
        return jdbc.sql("""
                UPDATE email_outbox SET claimed_until = clock_timestamp() + make_interval(secs => :lease),
                    updated_at = clock_timestamp()
                WHERE id = :id AND status = 'SENDING' AND dispatched_at IS NULL
                    AND claimed_until = :expected AND claimed_until > clock_timestamp()
                """).param("lease", (double) lease.toSeconds()).param("id", claim.id())
                .param("expected", claim.claimedUntil()).update() == 1;
    }

    /**
     * Rows whose claim lapsed (the worker died or stalled). One that never reached the provider call (no dispatched_at)
     * provably sent nothing and goes back to PENDING; one that did has an unknown outcome and becomes UNCERTAIN.
     */
    int recoverStale() {
        int back = jdbc.sql("""
                UPDATE email_outbox SET status = 'PENDING', claimed_until = NULL, attempts = GREATEST(attempts - 1, 0),
                    next_attempt_at = clock_timestamp(), updated_at = clock_timestamp()
                WHERE status = 'SENDING' AND claimed_until < clock_timestamp() AND dispatched_at IS NULL
                """).update();
        int lost = jdbc.sql("""
                UPDATE email_outbox SET status = 'UNCERTAIN', result_code = 'worker_lost', claimed_until = NULL,
                    completed_at = clock_timestamp(), updated_at = clock_timestamp()
                WHERE status = 'SENDING' AND claimed_until < clock_timestamp() AND dispatched_at IS NOT NULL
                """).update();
        return back + lost;
    }

    /** What the email is made of, read now. Empty when the invitation is gone. */
    Optional<InvitationEmailData> load(UUID invitationId) {
        return jdbc.sql("""
                SELECT i.id, i.invited_by, (i.status = 'PENDING' AND i.expires_at > clock_timestamp()) AS open,
                    (i.invitee_user_id IS NOT NULL AND EXISTS (SELECT 1 FROM trip_departures d
                        WHERE d.trip_id = i.trip_id AND d.user_id = i.invitee_user_id AND i.created_at <= d.departed_at)) AS voided,
                    COALESCE(i.invitee_email, ru.email) AS recipient_email,
                    t.name AS trip_name, t.destination_city, t.destination_country, t.start_date, t.end_date,
                    inv.display_name AS inviter_name, i.expires_at
                FROM trip_invitations i
                JOIN trips t ON t.id = i.trip_id
                JOIN users inv ON inv.id = i.invited_by
                LEFT JOIN users ru ON ru.id = i.invitee_user_id
                WHERE i.id = :id
                """).param("id", invitationId).query((rs, n) -> new InvitationEmailData(
                rs.getObject("id", UUID.class), rs.getObject("invited_by", UUID.class), rs.getBoolean("open"),
                rs.getBoolean("voided"), rs.getString("recipient_email"), rs.getString("trip_name"),
                rs.getString("destination_city"), rs.getString("destination_country"),
                rs.getObject("start_date", LocalDate.class), rs.getObject("end_date", LocalDate.class),
                rs.getString("inviter_name"), rs.getTimestamp("expires_at").toInstant())).optional();
    }

    /**
     * Atomically (advisory locks on recipient and inviter, taken in a fixed order, held to the end of the statement's
     * transaction) checks the per-recipient and per-inviter daily limits and, when both allow it, stamps the row as
     * dispatched with the recipient hash, so a concurrent worker sees this send. Call inside a transaction.
     *
     * @return true when the row may be sent
     */
    boolean markDispatchIfAllowed(UUID outboxId, UUID inviterId, String recipientHash, int perRecipient, int perInviter) {
        jdbc.sql("SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended('email-recipient:' || CAST(:hash AS text), 0))) l")
                .param("hash", recipientHash).query(Integer.class).single();
        jdbc.sql("SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended('email-inviter:' || CAST(:inviter AS text), 0))) l")
                .param("inviter", inviterId.toString()).query(Integer.class).single();
        Integer recipientCount = jdbc.sql("""
                SELECT count(*) FROM email_outbox WHERE recipient_hash = :hash AND id <> :id
                    AND dispatched_at > clock_timestamp() - interval '24 hours' AND status IN ('SENDING', 'ACCEPTED', 'UNCERTAIN')
                """).param("hash", recipientHash).param("id", outboxId).query(Integer.class).single();
        if (recipientCount >= perRecipient) {
            return false;
        }
        Integer inviterCount = jdbc.sql("""
                SELECT count(*) FROM email_outbox o JOIN trip_invitations i ON i.id = o.invitation_id
                WHERE i.invited_by = :inviter AND o.id <> :id
                    AND o.dispatched_at > clock_timestamp() - interval '24 hours' AND o.status IN ('SENDING', 'ACCEPTED', 'UNCERTAIN')
                """).param("inviter", inviterId).param("id", outboxId).query(Integer.class).single();
        if (inviterCount >= perInviter) {
            return false;
        }
        return jdbc.sql("""
                UPDATE email_outbox SET recipient_hash = :hash, dispatched_at = clock_timestamp(), updated_at = clock_timestamp()
                WHERE id = :id AND status = 'SENDING'
                """).param("hash", recipientHash).param("id", outboxId).update() == 1;
    }

    /** Takes one unit of today's (UTC) budget, atomically, or returns empty when it is used up. */
    Optional<LocalDate> reserveBudget(int dailyLimit) {
        return jdbc.sql("""
                INSERT INTO email_daily_budget (day, used) VALUES ((now() AT TIME ZONE 'UTC')::date, 1)
                ON CONFLICT (day) DO UPDATE SET used = email_daily_budget.used + 1 WHERE email_daily_budget.used < :limit
                RETURNING day
                """).param("limit", dailyLimit).query(LocalDate.class).optional();
    }

    /** Gives a unit back when the provider provably did not take the message. */
    void releaseBudget(LocalDate day) {
        jdbc.sql("UPDATE email_daily_budget SET used = GREATEST(used - 1, 0) WHERE day = :day").param("day", day).update();
    }

    int budgetUsedToday() {
        return jdbc.sql("SELECT COALESCE((SELECT used FROM email_daily_budget WHERE day = (now() AT TIME ZONE 'UTC')::date), 0)")
                .query(Integer.class).single();
    }

    /** Clears the dispatch stamp (the provider did not take it), so it no longer counts against the limits. */
    private static final String UNDISPATCH = "dispatched_at = NULL";

    void accepted(UUID id, String messageId) {
        jdbc.sql("""
                UPDATE email_outbox SET status = 'ACCEPTED', provider_message_id = :mid, result_code = 'accepted',
                    claimed_until = NULL, completed_at = clock_timestamp(), updated_at = clock_timestamp()
                WHERE id = :id AND status = 'SENDING'
                """).param("mid", messageId).param("id", id).update();
    }

    /** Terminal, with a fixed result code. {@code keepDispatch} is true only for an UNCERTAIN outcome. */
    void finish(UUID id, String status, String code, boolean keepDispatch) {
        jdbc.sql("UPDATE email_outbox SET status = :status, result_code = :code, claimed_until = NULL, "
                + (keepDispatch ? "" : UNDISPATCH + ", ")
                + "completed_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = :id AND status = 'SENDING'")
                .param("status", status).param("code", code).param("id", id).update();
    }

    /** Back to PENDING for a later attempt; {@code refundAttempt} when the attempt did not count (budget, limits). */
    void retryAt(UUID id, Duration delay, String code, boolean refundAttempt) {
        jdbc.sql("UPDATE email_outbox SET status = 'PENDING', result_code = :code, claimed_until = NULL, "
                + UNDISPATCH + (refundAttempt ? ", attempts = GREATEST(attempts - 1, 0)" : "")
                + ", next_attempt_at = clock_timestamp() + make_interval(secs => :delay), updated_at = clock_timestamp() "
                + "WHERE id = :id AND status = 'SENDING'")
                .param("code", code).param("delay", (double) delay.toSeconds()).param("id", id).update();
    }

    /** Seconds until the next UTC midnight: when an exhausted daily budget starts over. */
    long secondsUntilBudgetReset() {
        return jdbc.sql("SELECT CEIL(EXTRACT(EPOCH FROM (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day' - (now() AT TIME ZONE 'UTC'))))::bigint")
                .query(Long.class).single();
    }

    /** Finished rows are kept this long (days): enough to investigate a complaint, then they go. */
    static final int RETENTION_DAYS = 30;
    /** Budget days are kept this long (days). */
    static final int BUDGET_RETENTION_DAYS = 14;
    private static final int PRUNE_BATCH = 500;

    /**
     * Housekeeping, run hourly by the worker: finished rows (ACCEPTED, UNCERTAIN, FAILED, SKIPPED) older than
     * {@link #RETENTION_DAYS}, and budget days older than {@link #BUDGET_RETENTION_DAYS}. Deletes in small batches
     * (one short statement each) so it never holds a connection or locks for long. PENDING and SENDING rows are
     * never pruned.
     *
     * @return the number of outbox rows removed
     */
    int prune() {
        int total = 0;
        int n;
        do {
            n = jdbc.sql("DELETE FROM email_outbox WHERE id IN (SELECT id FROM email_outbox WHERE completed_at < "
                    + "clock_timestamp() - make_interval(days => :days) ORDER BY completed_at LIMIT " + PRUNE_BATCH + ")")
                    .param("days", RETENTION_DAYS).update();
            total += n;
        } while (n == PRUNE_BATCH);
        jdbc.sql("DELETE FROM email_daily_budget WHERE day < (now() AT TIME ZONE 'UTC')::date - :days")
                .param("days", BUDGET_RETENTION_DAYS).update();
        return total;
    }
}
