package com.tripsync.places;

import com.tripsync.common.GeoapifyGate;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The limits on OUTBOUND provider requests. One admission is one request and so one credit; it is counted when it is
 * admitted, whatever happens next, because a failed call may have been charged. What is rejected consumes nothing.
 *
 * <p>One decision under one lock. The lasting limits come first, and when several of them are reached the one with
 * the LONGEST wait answers, so that Retry-After is never followed by another long refusal:
 * <ul>
 *   <li>per user per minute or per day: 429 {@code place_search_throttled};</li>
 *   <li>daily budget of everyone: 503 {@code place_search_quota_exhausted}.</li>
 * </ul>
 * Only then the passing ones, 503 {@code place_search_busy}: everyone per second, and requests in flight, both of
 * which are the {@link GeoapifyGate} shared with routing. Nothing waits or queues.
 * "Per day" is any 24 hours (a sliding window), not a calendar day: the provider does not say when its daily quota
 * resets, and a sliding window stays within it whenever that is.
 *
 * <p>All state is the list of admissions of the last 24 hours, so it never holds more than {@code dailyBudget}
 * entries and nothing a user does can push another's count out of it. It is in memory: a restart forgets it and each
 * instance has its own, so this is not a spending cap.
 */
final class PlaceSearchThrottle {

    private static final Logger log = LoggerFactory.getLogger(PlaceSearchThrottle.class);

    private static final long SECOND = 1_000;
    private static final long MINUTE = 60 * SECOND;
    private static final long DAY = Duration.ofDays(1).toMillis();
    private static final int[] BUDGET_ALERTS = {50, 80, 100};

    private record Admission(long at, UUID user) {
    }

    /** One request in flight, until closed; closing is idempotent. */
    final class Permit implements AutoCloseable {
        private final AtomicBoolean open = new AtomicBoolean(true);
        private final GeoapifyGate.Slot slot;

        private Permit(GeoapifyGate.Slot slot) {
            this.slot = slot;
        }

        @Override
        public void close() {
            if (open.compareAndSet(true, false)) {
                synchronized (lock) {
                    inFlight--;
                }
                slot.close();
            }
        }
    }

    private final Clock clock;
    private final int perUserPerMinute;
    private final int perUserPerDay;
    private final GeoapifyGate gate;
    private final int dailyBudget;
    private final ArrayDeque<Admission> lastDay = new ArrayDeque<>();
    private final Object lock = new Object();
    private int inFlight;
    private int reported;

    /** With a gate of its own, for use without routing. */
    PlaceSearchThrottle(PlaceSearchProperties properties, Clock clock) {
        this(properties, clock, new GeoapifyGate(clock, properties.globalPerSecond(), properties.globalConcurrent()));
    }

    PlaceSearchThrottle(PlaceSearchProperties properties, Clock clock, GeoapifyGate gate) {
        this.gate = gate;
        this.clock = clock;
        this.perUserPerMinute = properties.perUserPerMinute();
        this.perUserPerDay = properties.perUserPerDay();
        this.dailyBudget = properties.dailyBudget();
    }

    /**
     * An admission stamped later than now means the clock stepped back. It stays counted, as if made now: left in
     * the future it would hold the short windows closed until the clock caught up.
     */
    private void clampToPresent(long now) {
        if (lastDay.stream().anyMatch(admission -> admission.at() > now)) {
            for (int i = lastDay.size(); i > 0; i--) {
                Admission admission = lastDay.removeFirst();
                lastDay.addLast(new Admission(Math.min(admission.at(), now), admission.user()));
            }
        }
    }

    /** @throws PlaceSearchException a limit is hit; nothing was consumed */
    Permit acquire(UUID user) {
        java.util.Objects.requireNonNull(user, "user");
        synchronized (lock) {
            long now = clock.millis();
            clampToPresent(now);
            lastDay.removeIf(admission -> admission.at() <= now - DAY);
            // What has aged out can be reported again when it is reached again.
            reported = Math.min(reported, threshold());
            int mineMinute = 0;
            int mineDay = 0;
            long oldestMineMinute = now;
            long oldestMineDay = now;
            long oldest = now;
            for (Admission admission : lastDay) {
                oldest = Math.min(oldest, admission.at());
                if (admission.user().equals(user)) {
                    mineDay++;
                    oldestMineDay = Math.min(oldestMineDay, admission.at());
                    if (admission.at() > now - MINUTE) {
                        mineMinute++;
                        oldestMineMinute = Math.min(oldestMineMinute, admission.at());
                    }
                }
            }
            long mineWait = Math.max(
                    mineMinute >= perUserPerMinute ? secondsUntil(oldestMineMinute + MINUTE, now, MINUTE) : 0,
                    mineDay >= perUserPerDay ? secondsUntil(oldestMineDay + DAY, now, DAY) : 0);
            long budgetWait = lastDay.size() >= dailyBudget ? secondsUntil(oldest + DAY, now, DAY) : 0;
            if (budgetWait > mineWait) {
                throw PlaceSearchException.quotaExhausted(budgetWait);
            }
            if (mineWait > 0) {
                throw PlaceSearchException.throttled(mineWait);
            }
            GeoapifyGate.Slot slot = gate.tryAcquire(0);
            if (slot == null) {
                throw PlaceSearchException.busy(1);
            }
            lastDay.addLast(new Admission(now, user));
            inFlight++;
            reportBudget();
            return new Permit(slot);
        }
    }

    /** Whole seconds, from 1 to the window. */
    private static long secondsUntil(long at, long now, long window) {
        return Math.max(1, (Math.max(0, Math.min(at - now, window)) + SECOND - 1) / SECOND);
    }

    /** The highest alert threshold, in percent, that the use of the budget has reached; 0 for none. */
    private int threshold() {
        int reached = 0;
        for (int percent : BUDGET_ALERTS) {
            if (lastDay.size() * 100L >= (long) dailyBudget * percent) {
                reached = percent;
            }
        }
        return reached;
    }

    /** Once each time the use of the budget rises past 50, 80 and 100 percent. Numbers only. */
    private void reportBudget() {
        int reached = threshold();
        if (reached > reported) {
            log.warn("Place search has used {}% of its daily budget ({} of {} requests in 24 hours)", reached,
                    lastDay.size(), dailyBudget);
            reported = reached;
        }
    }

    /** Requests in flight (for tests of permit release). */
    int inFlight() {
        synchronized (lock) {
            return inFlight;
        }
    }

    /** Admissions held (for tests of the memory bound). */
    int tracked() {
        synchronized (lock) {
            return lastDay.size();
        }
    }
}
