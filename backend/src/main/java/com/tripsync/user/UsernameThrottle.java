package com.tripsync.user;

import java.time.Clock;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * Bounded in-memory limiter for username operations: claim/change and the exact username resolution of an
 * invitation by username (one shared budget). Same design as the email-verification throttle: sliding 60 s windows, one decision under one lock, the
 * first failing rule answers and a rejected attempt consumes nothing: (1) per user (key: the validated JWT
 * subject), (2) global. The per-user map is an LRU bounded by {@code maxTrackedUsers}; evicting an entry only
 * resets that user's budget and never touches the global window. Per application instance only. No I/O inside the
 * lock. It is not an authentication mechanism.
 */
public final class UsernameThrottle {

    static final long WINDOW_MILLIS = 60_000;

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
            return Math.max(1, (Math.max(0, Math.min(millis, WINDOW_MILLIS)) + 999) / 1000);
        }
    }

    private final Clock clock;
    private final int perUser;
    private final Window global;
    private final Map<UUID, Window> users;
    private final Object lock = new Object();

    public UsernameThrottle(UsernameThrottleProperties props, Clock clock) {
        props.validate();
        this.clock = clock;
        this.perUser = props.perUserPerMinute();
        this.global = new Window(props.globalPerMinute());
        int max = props.maxTrackedUsers();
        this.users = new LinkedHashMap<>(16, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<UUID, Window> eldest) {
                return size() > max;
            }
        };
    }

    /** Counts one operation of {@code user}. @throws UsernameThrottledException a limit is hit (nothing consumed) */
    public void acquire(UUID user) {
        Objects.requireNonNull(user, "user");
        long now = clock.millis();
        synchronized (lock) {
            Window mine = users.get(user);
            if (mine != null) {
                mine.prune(now);
                if (mine.full()) {
                    throw new UsernameThrottledException(mine.retryAfterSeconds(now));
                }
            }
            global.prune(now);
            if (global.full()) {
                throw new UsernameThrottledException(global.retryAfterSeconds(now));
            }
            if (mine == null) {
                mine = new Window(perUser);
                users.put(user, mine);
            }
            mine.record(now);
            global.record(now);
        }
    }

    /** Number of users with state (tests of the size bound). */
    int trackedUsers() {
        synchronized (lock) {
            return users.size();
        }
    }
}
