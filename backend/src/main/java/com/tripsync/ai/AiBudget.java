package com.tripsync.ai;

import com.tripsync.ai.AiLimitException.Reason;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Iterator;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The limits on requests to the AI provider: requests per minute and per day, tokens per day and requests in flight,
 * each per user and for everyone. Nothing waits or queues, and what is refused consumes nothing.
 *
 * <p>Tokens are RESERVED when a request is admitted (an upper estimate) and replaced by the real number when the
 * provider reports it; without a report the reservation stands, because the request may have been billed. "Per day"
 * is any 24 hours (a sliding window). When several limits are reached, the one with the longest wait answers.
 *
 * <p>The windows follow the wall clock: setting it far forward empties them. All state is the list of admissions of the last 24 hours, at most {@code globalPerDay} of them, plus those still
 * in flight. It is in memory: a restart forgets it and each instance has its own, so this is NOT a spending cap.
 */
final class AiBudget {

    private static final Logger log = LoggerFactory.getLogger(AiBudget.class);

    private static final long MINUTE = 60_000;
    private static final long DAY = Duration.ofDays(1).toMillis();
    private static final int[] BUDGET_ALERTS = {50, 80, 100};
    /** How far below an alert the use must fall, in percent of the budget, before it is given again. */
    private static final int ALERT_MARGIN = 10;
    private static final long REFUSAL_LOG_INTERVAL = Duration.ofHours(1).toMillis();

    private static final class Entry {
        private long at;
        private final UUID user;
        private long tokens;

        private Entry(long at, UUID user, long tokens) {
            this.at = at;
            this.user = user;
            this.tokens = tokens;
        }
    }

    /** One admitted request. Closing frees its place in flight and leaves what it is charged. */
    final class Admission implements AutoCloseable {

        private final Entry entry;
        private boolean open = true;

        private Admission(Entry entry) {
            this.entry = entry;
        }

        /** Replaces the reservation by what was really used, which may be more. */
        void settle(long tokens) {
            synchronized (lock) {
                entry.tokens = Math.max(0, tokens);
                report();
            }
        }

        /** Nothing was sent: the request and its tokens are not counted. */
        void cancel() {
            synchronized (lock) {
                lastDay.remove(entry);
            }
        }

        @Override
        public void close() {
            synchronized (lock) {
                if (open) {
                    open = false;
                    inFlight.remove(entry);
                }
            }
        }
    }

    private final Clock clock;
    private final AiProperties limits;
    private final ArrayDeque<Entry> lastDay = new ArrayDeque<>();
    private final ArrayDeque<Entry> inFlight = new ArrayDeque<>();
    private final Object lock = new Object();
    private int reported;
    private Long refusalLoggedAt;

    AiBudget(AiProperties limits, Clock clock) {
        this.limits = limits;
        this.clock = clock;
    }

    /**
     * Admits one request and reserves {@code tokens} for it.
     *
     * @throws AiLimitException a limit is reached; nothing was consumed
     */
    Admission admit(UUID user, long tokens) {
        Objects.requireNonNull(user, "user");
        if (tokens < 0 || tokens > limits.perUserTokensPerDay()) {
            throw new AiLimitException(Reason.USER_TOKENS, DAY / 1000);
        }
        synchronized (lock) {
            long now = clock.millis();
            // A clock stepped back must not hold the windows closed until it catches up.
            lastDay.forEach(entry -> entry.at = Math.min(entry.at, now));
            lastDay.removeIf(entry -> entry.at <= now - DAY);
            reported = Math.min(reported, threshold(ALERT_MARGIN));
            refuseIfReached(user, tokens, now);
            if (inFlight.stream().filter(entry -> entry.user.equals(user)).count() >= limits.perUserConcurrent()) {
                throw new AiLimitException(Reason.USER_BUSY, 1);
            }
            if (inFlight.size() >= limits.globalConcurrent()) {
                throw new AiLimitException(Reason.BUSY, 1);
            }
            Entry entry = new Entry(now, user, tokens);
            lastDay.addLast(entry);
            inFlight.addLast(entry);
            report();
            return new Admission(entry);
        }
    }

    private void refuseIfReached(UUID user, long tokens, long now) {
        Worst worst = new Worst();
        worst.consider(Reason.USER_REQUESTS, requestWait(user, MINUTE, limits.perUserPerMinute(), now));
        worst.consider(Reason.USER_REQUESTS, requestWait(user, DAY, limits.perUserPerDay(), now));
        worst.consider(Reason.GLOBAL_REQUESTS, requestWait(null, MINUTE, limits.globalPerMinute(), now));
        worst.consider(Reason.GLOBAL_REQUESTS, requestWait(null, DAY, limits.globalPerDay(), now));
        worst.consider(Reason.USER_TOKENS, tokenWait(user, tokens, limits.perUserTokensPerDay(), now));
        worst.consider(Reason.GLOBAL_TOKENS, tokenWait(null, tokens, limits.globalTokensPerDay(), now));
        if (worst.reason == Reason.GLOBAL_TOKENS || worst.reason == Reason.GLOBAL_REQUESTS) {
            logRefusal(worst.reason, now);
        }
        if (worst.reason != null) {
            throw new AiLimitException(worst.reason, Math.max(1, (worst.millis + 999) / 1000));
        }
    }

    private static final class Worst {
        private Reason reason;
        private long millis;

        private void consider(Reason candidate, long wait) {
            if (wait > millis) {
                reason = candidate;
                millis = wait;
            }
        }
    }

    /** Milliseconds until one more request fits in the window; 0 when it fits now. */
    private long requestWait(UUID user, long window, int limit, long now) {
        int count = 0;
        for (Entry entry : lastDay) {
            if (entry.at > now - window && (user == null || entry.user.equals(user))) {
                count++;
            }
        }
        int excess = count - limit + 1;
        for (Iterator<Entry> oldest = lastDay.iterator(); excess > 0 && oldest.hasNext(); ) {
            Entry entry = oldest.next();
            if (entry.at > now - window && (user == null || entry.user.equals(user)) && --excess == 0) {
                return Math.max(1, entry.at + window - now);
            }
        }
        return 0;
    }

    /** Milliseconds until {@code tokens} more fit in the day; 0 when they fit now. */
    private long tokenWait(UUID user, long tokens, long limit, long now) {
        long used = 0;
        for (Entry entry : lastDay) {
            if (user == null || entry.user.equals(user)) {
                used += entry.tokens;
            }
        }
        long excess = used + tokens - limit;
        for (Iterator<Entry> oldest = lastDay.iterator(); excess > 0 && oldest.hasNext(); ) {
            Entry entry = oldest.next();
            if (user == null || entry.user.equals(user)) {
                excess -= entry.tokens;
                if (excess <= 0) {
                    return Math.max(1, entry.at + DAY - now);
                }
            }
        }
        return excess > 0 ? DAY : 0;
    }

    private long used() {
        return lastDay.stream().mapToLong(entry -> entry.tokens).sum();
    }

    /** At most once an hour: everyone is being refused, which the percentages alone may not say. */
    private void logRefusal(Reason reason, long now) {
        if (refusalLoggedAt == null || now - refusalLoggedAt >= REFUSAL_LOG_INTERVAL || now < refusalLoggedAt) {
            refusalLoggedAt = now;
            log.warn("AI is refusing requests for everyone: {} ({} tokens used in 24 hours)", reason, used());
        }
    }

    /** The highest alert threshold, in percent, that the use plus {@code margin} percent reaches; 0 for none. */
    private int threshold(int margin) {
        long used = used();
        int reached = 0;
        for (int percent : BUDGET_ALERTS) {
            if (used * 100 >= limits.globalTokensPerDay() * (percent - margin)) {
                reached = percent;
            }
        }
        return reached;
    }

    /** Once each time the use rises past 50, 80 and 100 percent. Numbers only. */
    private void report() {
        int reached = threshold(0);
        if (reached > reported) {
            log.warn("AI has used {}% of its daily token budget ({} of {} tokens in 24 hours)", reached, used(),
                    limits.globalTokensPerDay());
            reported = reached;
        }
    }

    /** Tokens counted in the last 24 hours (for tests). */
    long usedTokens() {
        synchronized (lock) {
            return used();
        }
    }

    /** Requests in flight (for tests of release). */
    int inFlight() {
        synchronized (lock) {
            return inFlight.size();
        }
    }
}
