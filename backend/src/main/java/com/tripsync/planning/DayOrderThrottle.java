package com.tripsync.planning;

import java.time.Clock;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Semaphore;

/**
 * Limits on the CPU-bound suggestion route: a sliding minute per user and a number of searches at once for everyone.
 * Nothing waits: what cannot be done now is refused with the time to come back. A refused request consumes nothing.
 * The per-user state is an LRU of bounded size (eviction only resets that user's minute). In memory and per
 * instance: N instances allow N times as much, and a restart forgets.
 */
final class DayOrderThrottle {

    private static final long WINDOW_MILLIS = 60_000;

    /** Held while a search runs; closing gives the place back. */
    interface Permit extends AutoCloseable {
        @Override
        void close();
    }

    private final Clock clock;
    private final int perUser;
    private final Semaphore places;
    private final Map<UUID, ArrayDeque<Long>> users;

    DayOrderThrottle(DayOrderProperties properties, Clock clock) {
        properties.validate();
        this.clock = clock;
        this.perUser = properties.perUserPerMinute();
        this.places = new Semaphore(properties.concurrent());
        int max = properties.maxTrackedUsers();
        this.users = new LinkedHashMap<>(16, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<UUID, ArrayDeque<Long>> eldest) {
                return size() > max;
            }
        };
    }

    /** @throws DayOrderException 429: every place is taken, or the user has used their minute */
    Permit enter(UUID user) {
        if (!places.tryAcquire()) {
            throw DayOrderException.throttled(1);
        }
        boolean admitted = false;
        try {
            admit(user);
            admitted = true;
            return places::release;
        } finally {
            if (!admitted) {
                places.release();
            }
        }
    }

    private synchronized void admit(UUID user) {
        long now = clock.millis();
        ArrayDeque<Long> mine = users.computeIfAbsent(user, id -> new ArrayDeque<>());
        // A stamp from the future (the clock was set back) is dropped rather than left to lengthen the window.
        mine.removeIf(at -> at <= now - WINDOW_MILLIS || at > now);
        if (mine.size() >= perUser) {
            throw DayOrderException.throttled((mine.peekFirst() + WINDOW_MILLIS - now + 999) / 1000);
        }
        mine.addLast(now);
    }

    /** Places not taken (tests). */
    int free() {
        return places.availablePermits();
    }
}
