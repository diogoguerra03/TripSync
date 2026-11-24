package com.tripsync.auth;

import java.time.Clock;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Bounded in-memory limiter in front of the outbound Supabase verification. It protects Supabase (and our
 * request threads) from a burst of verification calls; it is NOT an authentication mechanism and caches no
 * identity or verification result.
 *
 * <p>One decision, taken under one lock in this order (the first failing rule answers, and a rejected attempt
 * consumes nothing):
 * <ol>
 *   <li>per user (key: the validated JWT subject): at most {@code perUserPerMinute} admitted attempts within the
 *       last 60 s (sliding window); Retry-After = time until this user's oldest attempt leaves the window;</li>
 *   <li>global rate: at most {@code globalPerMinute} admitted attempts of all users within the last 60 s;
 *       Retry-After = time until the oldest one leaves (at most 60 s). Independent of the per-user map, so
 *       evicting or flooding per-user entries can never evade it;</li>
 *   <li>global concurrency: at most {@code globalConcurrent} verifications in flight ({@link Semaphore#tryAcquire},
 *       never blocks); Retry-After is the fixed {@value #CONCURRENCY_RETRY_SECONDS} s.</li>
 * </ol>
 * An admitted attempt is counted when it starts, whatever its outcome (a failed verification also hits Supabase).
 * The permit returned must be closed (the decorator does it in {@code finally}); closing is idempotent.
 *
 * <p>The per-user state is a size-bounded LRU map (at most {@code maxTrackedUsers} entries, each holding at most
 * {@code perUserPerMinute} timestamps), so memory is bounded whatever the number of users. Evicting an entry only
 * resets that user's budget, which requires thousands of distinct valid accounts and still leaves the global
 * limits untouched.
 *
 * <p>Per instance only: N instances give N times the limits (see {@link EmailVerificationThrottleProperties}).
 * The critical section is a few map and deque operations, no I/O.
 */
final class EmailVerificationThrottle {

    static final long WINDOW_MILLIS = 60_000;
    static final int CONCURRENCY_RETRY_SECONDS = 1;

    /** Timestamps (epoch millis) of admitted attempts, oldest first; never more than {@code limit} are added. */
    private static final class Window {
        private final ArrayDeque<Long> stamps = new ArrayDeque<>();
        private final int limit;

        Window(int limit) {
            this.limit = limit;
        }

        void prune(long now) {
            while (!stamps.isEmpty() && stamps.peekFirst() <= now - WINDOW_MILLIS) {
                stamps.pollFirst();
            }
        }

        boolean full() {
            return stamps.size() >= limit;
        }

        void record(long now) {
            stamps.addLast(now);
        }

        /** Whole seconds until the oldest stamp leaves the window: 1..60 (a backwards clock step cannot inflate it). */
        long retryAfterSeconds(long now) {
            long millis = stamps.isEmpty() ? 0 : stamps.peekFirst() + WINDOW_MILLIS - now;
            long seconds = (Math.max(0, Math.min(millis, WINDOW_MILLIS)) + 999) / 1000;
            return Math.max(1, seconds);
        }
    }

    /** Holds one in-flight slot until closed. */
    final class Permit implements AutoCloseable {
        private final AtomicBoolean open = new AtomicBoolean(true);

        @Override
        public void close() {
            if (open.compareAndSet(true, false)) {
                inFlight.release();
            }
        }
    }

    private final Clock clock;
    private final int perUser;
    private final int maxConcurrent;
    private final Semaphore inFlight;
    private final Window global;
    private final Map<UUID, Window> users;
    private final Object lock = new Object();

    EmailVerificationThrottle(EmailVerificationThrottleProperties props, Clock clock) {
        this.clock = clock;
        this.perUser = props.perUserPerMinute();
        this.maxConcurrent = props.globalConcurrent();
        this.inFlight = new Semaphore(maxConcurrent);
        this.global = new Window(props.globalPerMinute());
        int max = props.maxTrackedUsers();
        this.users = new LinkedHashMap<>(16, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<UUID, Window> eldest) {
                return size() > max;
            }
        };
    }

    /**
     * @throws VerificationThrottledException a limit is hit (nothing is consumed)
     */
    Permit acquire(UUID user) {
        java.util.Objects.requireNonNull(user, "user"); // LinkedHashMap would accept null: never admit an anonymous key
        long now = clock.millis();
        synchronized (lock) {
            Window mine = users.get(user);
            if (mine != null) {
                mine.prune(now);
                if (mine.full()) {
                    throw new VerificationThrottledException(mine.retryAfterSeconds(now));
                }
            }
            global.prune(now);
            if (global.full()) {
                throw new VerificationThrottledException(global.retryAfterSeconds(now));
            }
            if (!inFlight.tryAcquire()) {
                throw new VerificationThrottledException(CONCURRENCY_RETRY_SECONDS);
            }
            if (mine == null) {
                mine = new Window(perUser);
                users.put(user, mine);
            }
            mine.record(now);
            global.record(now);
            return new Permit();
        }
    }

    /** Number of users with state (for tests of the size bound). */
    int trackedUsers() {
        synchronized (lock) {
            return users.size();
        }
    }

    /** Verifications in flight (for tests of permit release). */
    int inFlight() {
        return maxConcurrent - inFlight.availablePermits();
    }
}
