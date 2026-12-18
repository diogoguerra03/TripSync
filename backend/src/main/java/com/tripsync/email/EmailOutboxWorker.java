package com.tripsync.email;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Delivers the outbox, one small batch at a time, on ONE daemon thread (cheap on a free-tier instance). Several
 * instances are safe: rows are claimed with SKIP LOCKED, the daily budget is one atomic upsert and the per-recipient
 * and per-inviter limits are decided under advisory locks.
 *
 * <p>For each claimed row, in this order, with NO transaction open during the provider request:
 * <ol>
 *   <li>read the invitation as it is NOW: gone, revoked, accepted, declined, expired or voided: SKIPPED, nothing sent;</li>
 *   <li>the recipient: the address the owner typed, or the invited user's own account address (resolved here, never
 *       returned to anybody): none usable: SKIPPED;</li>
 *   <li>per-recipient and per-inviter daily limits (and stamp the row as dispatched): over a limit: SKIPPED;</li>
 *   <li>one unit of the daily budget: none left: the row waits for the next UTC day, its attempt refunded;</li>
 *   <li>the provider request, then ONE statement records the outcome (see {@link SendResult}): accepted; not sent and
 *       retryable (bounded attempts, exponential backoff, honouring Retry-After); not sent for good; or UNCERTAIN
 *       (never retried: the provider has no documented idempotency key, so a retry could email twice).</li>
 * </ol>
 * A crash between claim and request is recovered to PENDING; one after the request started becomes UNCERTAIN.
 * Logging: only fixed codes and counts, never an address, a name, a link or provider text.
 */
public class EmailOutboxWorker implements SmartLifecycle {

    private static final Logger log = LoggerFactory.getLogger(EmailOutboxWorker.class);

    private final EmailOutbox outbox;
    private final EmailSender sender;
    private final EmailProperties properties;
    private final TransactionTemplate transaction;
    private ScheduledExecutorService executor;
    private volatile boolean running;
    private long lastPrune;

    public EmailOutboxWorker(EmailOutbox outbox, EmailSender sender, EmailProperties properties,
            TransactionTemplate transaction) {
        this.outbox = outbox;
        this.sender = sender;
        this.properties = properties;
        this.transaction = transaction;
    }

    @Override
    public void start() {
        executor = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "email-outbox");
            t.setDaemon(true);
            return t;
        });
        executor.scheduleWithFixedDelay(this::tick, properties.pollInterval().toMillis(), properties.pollInterval().toMillis(), TimeUnit.MILLISECONDS);
        running = true;
        log.info("Email outbox worker started (poll {}s, daily limit {})", properties.pollInterval().toSeconds(),
                properties.dailyLimit());
    }

    @Override
    public void stop() {
        running = false;
        if (executor != null) {
            executor.shutdownNow();
        }
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    private void tick() {
        try {
            runOnce();
        } catch (RuntimeException e) {
            log.warn("Email outbox pass failed: {}", e.getClass().getName());
        }
    }

    /** One pass; public for tests. Returns the rows handled. */
    public int runOnce() {
        int recovered = outbox.recoverStale();
        if (recovered > 0) {
            log.warn("Email outbox: {} claimed row(s) recovered after a lapsed claim", recovered);
        }
        long now = System.currentTimeMillis();
        if (now - lastPrune > 3_600_000L) {
            lastPrune = now;
            outbox.prune();
        }
        List<EmailOutbox.Claim> claims = outbox.claim(properties.batchSize(), properties.claimLease());
        for (EmailOutbox.Claim claim : claims) {
            if (!running && executor != null && executor.isShutdown()) {
                break; // shutting down: the rest stays claimed and is recovered by the lease
            }
            try {
                process(claim);
            } catch (RuntimeException e) {
                // The row stays SENDING; the lease decides (back to PENDING if no request began, else UNCERTAIN).
                log.warn("Email outbox row failed: {}", e.getClass().getName());
            }
        }
        return claims.size();
    }

    void process(EmailOutbox.Claim claim) {
        if (!outbox.renewClaim(claim, properties.claimLease())) {
            // The lease lapsed while earlier rows of the batch were sent and the row was recovered (and maybe claimed
            // again by another instance): it is not ours any more, and sending it could email the recipient twice.
            log.warn("Email outbox: a claim lapsed before its row was handled; left to the new owner");
            return;
        }
        Optional<InvitationEmailData> found = outbox.load(claim.invitationId());
        if (found.isEmpty()) {
            skip(claim, "invitation_gone");
            return;
        }
        InvitationEmailData data = found.get();
        if (!data.open()) {
            skip(claim, "invitation_not_open");
            return;
        }
        if (data.voided()) {
            skip(claim, "invitation_voided");
            return;
        }
        String recipient = normalize(data.recipientEmail());
        if (recipient == null) {
            skip(claim, "no_recipient");
            return;
        }
        EmailMessage message;
        try {
            message = InvitationEmail.build(data, recipient, properties.webBase().toString().replaceAll("/+$", ""));
        } catch (IllegalArgumentException e) {
            outbox.finish(claim.id(), "FAILED", "unbuildable", false);
            return;
        }
        Boolean allowed = transaction.execute(status -> outbox.markDispatchIfAllowed(claim.id(), data.inviterId(),
                sha256(recipient), properties.perRecipientPerDay(), properties.perInviterPerDay()));
        if (!Boolean.TRUE.equals(allowed)) {
            skip(claim, "rate_limited");
            return;
        }
        Optional<LocalDate> day = outbox.reserveBudget(properties.dailyLimit());
        if (day.isEmpty()) {
            long wait = outbox.secondsUntilBudgetReset() + ThreadLocalRandom.current().nextLong(0, 300);
            outbox.retryAt(claim.id(), Duration.ofSeconds(wait), "daily_budget", true);
            return;
        }
        SendResult result = sender.send(message);
        switch (result.kind()) {
            case ACCEPTED -> outbox.accepted(claim.id(), result.messageId());
            case UNCERTAIN -> {
                outbox.finish(claim.id(), "UNCERTAIN", result.code(), true); // the budget unit stays spent
                log.warn("Email outcome uncertain ({}); not retried", result.code());
            }
            case NOT_SENT_PERMANENT -> {
                outbox.releaseBudget(day.get());
                outbox.finish(claim.id(), "FAILED", result.code(), false);
                log.warn("Email refused by the provider ({})", result.code());
            }
            case NOT_SENT_RETRYABLE -> {
                outbox.releaseBudget(day.get());
                if (claim.attempts() >= properties.maxAttempts()) {
                    outbox.finish(claim.id(), "FAILED", "retries_exhausted", false);
                    log.warn("Email not sent after {} attempts ({})", claim.attempts(), result.code());
                } else {
                    outbox.retryAt(claim.id(), delay(claim.attempts(), result.retryAfter()), result.code(), false);
                }
            }
        }
    }

    private void skip(EmailOutbox.Claim claim, String code) {
        outbox.finish(claim.id(), "SKIPPED", code, false);
    }

    /** 30 s, 2 min, 8 min, ... capped at 1 h, plus up to 10% jitter; a longer Retry-After wins. */
    static Duration delay(int attempts, Duration retryAfter) {
        long seconds = Math.min(3600, 30L * (1L << Math.min(2 * (Math.max(attempts, 1) - 1), 12)));
        if (retryAfter != null) {
            seconds = Math.max(seconds, retryAfter.toSeconds());
        }
        return Duration.ofSeconds(seconds + ThreadLocalRandom.current().nextLong(0, seconds / 10 + 1));
    }

    /** Lower-cased and checked: one plain address, no whitespace or separators (it becomes a provider field). */
    static String normalize(String email) {
        if (email == null) {
            return null;
        }
        String e = email.strip().toLowerCase(Locale.ROOT);
        if (e.length() < 3 || e.length() > 254 || e.chars().filter(c -> c == '@').count() != 1
                || e.chars().anyMatch(c -> c <= 32 || c > 126 || c == '<' || c == '>' || c == ',' || c == ';' || c == '"'
                || c == '\\' || c == '(' || c == ')')
                || e.startsWith("@") || e.endsWith("@")) {
            return null;
        }
        return e;
    }

    static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
