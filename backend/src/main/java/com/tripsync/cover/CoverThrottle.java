package com.tripsync.cover;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * The limits on OUTBOUND provider requests. An operation reserves all the requests it may make before the first
 * one: a search one, a choice two (the photograph and its download tracking), so tracking is never refused after a
 * cover was saved. Each request counts from its reservation, whatever happens to it; on close, those never
 * attempted are given back. What is refused consumes nothing.
 *
 * <p>One decision under one lock, per any rolling hour or minute (never calendar ones). Searches stop at a lower
 * total than choices, which leaves room to choose from what was found. When several lasting limits are reached the
 * one with the LONGEST wait answers: the user's own (429), or the shared ones (503): the application's total and
 * what the provider last said remains ({@code X-Ratelimit-Remaining}). The provider does not say when its limit
 * resets, so a low figure is believed for one hour from when it was heard, or until a later answer says otherwise.
 * Only then the passing ones (503, try again shortly): too many operations in flight, or a provider figure that
 * is high enough only until the requests in flight, which it may not include yet, are taken from it. Nothing waits
 * or queues.
 *
 * <p>The state is at most {@code globalPerHour} entries. It is in memory: a restart forgets it, each instance has
 * its own and other users of the same key are not seen, so this is NOT a guaranteed cap.
 */
final class CoverThrottle {

    private static final long MINUTE = Duration.ofMinutes(1).toMillis();
    private static final long HOUR = Duration.ofHours(1).toMillis();

    private static final int SEARCH_REQUESTS = 1;
    private static final int CHOICE_REQUESTS = 2;

    /** One counted request; identity matters, two of them are never equal. */
    private static final class Slot {
        private long at;
        private final UUID user;

        private Slot(long at, UUID user) {
            this.at = at;
            this.user = user;
        }
    }

    /** The requests of one operation, and its place among those in flight, until closed. */
    final class Reservation implements AutoCloseable {
        private final ArrayDeque<Slot> unused = new ArrayDeque<>();
        private int attempted;
        private boolean closed;

        /**
         * Requests the provider's last figure may not include: those not yet made and the latest one made. An
         * earlier one has been answered, or the next would not have started.
         */
        private int outstanding() {
            return unused.size() + (attempted > 0 ? 1 : 0);
        }

        /** Call immediately before each request. */
        void attempt() {
            synchronized (lock) {
                Slot slot = unused.poll();
                if (slot == null || closed) {
                    throw new IllegalStateException("No reserved request left");
                }
                slot.at = Math.max(slot.at, clock.millis());
                attempted++;
            }
        }

        @Override
        public void close() {
            synchronized (lock) {
                if (!closed) {
                    closed = true;
                    lastHour.removeAll(unused);
                    unused.clear();
                    open.remove(this);
                }
            }
        }
    }

    private final Clock clock;
    private final int globalPerHour;
    private final int searchCeiling;
    private final int perUserPerHour;
    private final int perUserPerMinute;
    private final int concurrent;
    private final List<Slot> lastHour = new ArrayList<>();
    private final Object lock = new Object();
    /** The operations in flight; at most {@code concurrent}. */
    private final List<Reservation> open = new ArrayList<>();
    /** What the provider last said remains, and when; -1 before it said anything. */
    private int providerRemaining = -1;
    private long providerHeardAt;

    CoverThrottle(UnsplashProperties properties, Clock clock) {
        this.clock = clock;
        this.globalPerHour = properties.globalPerHour();
        this.searchCeiling = properties.searchCeiling();
        this.perUserPerHour = properties.perUserPerHour();
        this.perUserPerMinute = properties.perUserPerMinute();
        this.concurrent = properties.concurrent();
    }

    /** @throws CoverException a limit is hit; nothing was consumed */
    Reservation reserveSearch(UUID user) {
        // The provider must also have room left for a choice after this search.
        return reserve(user, SEARCH_REQUESTS, searchCeiling, SEARCH_REQUESTS + CHOICE_REQUESTS);
    }

    /** @throws CoverException a limit is hit; nothing was consumed */
    Reservation reserveChoice(UUID user) {
        return reserve(user, CHOICE_REQUESTS, globalPerHour, CHOICE_REQUESTS);
    }

    void providerRemaining(int remaining) {
        synchronized (lock) {
            providerRemaining = Math.max(0, remaining);
            providerHeardAt = clock.millis();
        }
    }

    private Reservation reserve(UUID user, int requests, int globalLimit, int providerNeeds) {
        java.util.Objects.requireNonNull(user, "user");
        synchronized (lock) {
            long now = clock.millis();
            // A clock that stepped back leaves entries in the future: they count as made now.
            lastHour.forEach(slot -> slot.at = Math.min(slot.at, now));
            providerHeardAt = Math.min(providerHeardAt, now);
            lastHour.removeIf(slot -> slot.at <= now - HOUR);

            List<Long> everyone = lastHour.stream().map(slot -> slot.at).sorted().toList();
            List<Long> mine = lastHour.stream().filter(slot -> slot.user.equals(user)).map(slot -> slot.at)
                    .sorted().toList();
            List<Long> mineMinute = mine.stream().filter(at -> at > now - MINUTE).toList();

            long mineWait = Math.max(wait(mine, requests, perUserPerHour, HOUR, now),
                    wait(mineMinute, requests, perUserPerMinute, MINUTE, now));
            long sharedWait = wait(everyone, requests, globalLimit, HOUR, now);
            boolean heard = providerRemaining >= 0 && now < providerHeardAt + HOUR;
            if (heard && providerRemaining < providerNeeds) {
                sharedWait = Math.max(sharedWait, seconds(providerHeardAt + HOUR - now));
            }
            if (sharedWait > mineWait) {
                throw CoverException.quotaExhausted(sharedWait);
            }
            if (mineWait > 0) {
                throw CoverException.throttled(mineWait);
            }
            int outstanding = open.stream().mapToInt(Reservation::outstanding).sum();
            if (open.size() >= concurrent || (heard && providerRemaining - outstanding < providerNeeds)) {
                throw CoverException.busy(1);
            }
            Reservation reservation = new Reservation();
            for (int i = 0; i < requests; i++) {
                Slot slot = new Slot(now, user);
                lastHour.add(slot);
                reservation.unused.add(slot);
            }
            open.add(reservation);
            return reservation;
        }
    }

    /** Seconds until {@code requests} more fit under the limit; 0 when they do now. {@code times} is sorted. */
    private static long wait(List<Long> times, int requests, int limit, long window, long now) {
        int over = times.size() + requests - limit;
        if (over <= 0) {
            return 0;
        }
        if (over > times.size()) {
            return seconds(window); // never fits under this limit
        }
        return seconds(times.get(over - 1) + window - now);
    }

    private static long seconds(long millis) {
        return Math.max(1, (millis + 999) / 1000);
    }

    /** Requests counted now (for tests). */
    int counted() {
        synchronized (lock) {
            return lastHour.size();
        }
    }

    /** Operations in flight (for tests). */
    int inFlight() {
        synchronized (lock) {
            return open.size();
        }
    }
}
