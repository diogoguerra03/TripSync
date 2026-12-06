package com.tripsync.planning;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Planning's share of the Geoapify key, in the provider's CREDITS, per user and for everyone, in any 24 hours (a
 * sliding window: the provider does not say when its daily quota resets).
 *
 * <p>A generation RESERVES its worst case before the first request, so the sum of what concurrent generations may
 * spend never passes the limits. When it ends, {@link #settle} replaces the reservation by what was really spent:
 * requests that were never sent cost nothing, a request that may have been charged costs what it was reserved for,
 * and a request the provider answered costs what the answer says, which is never trusted to be less than one credit
 * and may be MORE than was reserved (then the larger number stands and the next requests are refused sooner).
 *
 * <p>In memory and per instance: a restart forgets it, N instances allow N times as much, and it does not see what
 * other applications spend of the same key. It is NOT a guaranteed spending cap. It never holds more than
 * {@code dailyBudget} charges, as each is at least one credit. The window uses the wall clock: a large forward step
 * of the clock expires charges early.
 */
final class PlanningCredits {

    private static final Logger log = LoggerFactory.getLogger(PlanningCredits.class);

    private static final long DAY = Duration.ofDays(1).toMillis();
    private static final int[] BUDGET_ALERTS = {50, 80, 100};

    /** Why a reservation was refused, and for how long. */
    record Refusal(boolean everyone, long retryAfterSeconds) {
    }

    static final class Charge {

        private final UUID user;
        private long at;
        private int credits;

        private Charge(UUID user, long at, int credits) {
            this.user = user;
            this.at = at;
            this.credits = credits;
        }
    }

    /** Either a charge or a refusal. */
    record Decision(Charge charge, Refusal refusal) {
    }

    private final Clock clock;
    private final int dailyBudget;
    private final int perUserPerDay;
    private final ArrayDeque<Charge> lastDay = new ArrayDeque<>();
    private int reported;

    PlanningCredits(int dailyBudget, int perUserPerDay, Clock clock) {
        this.dailyBudget = dailyBudget;
        this.perUserPerDay = perUserPerDay;
        this.clock = clock;
    }

    /** Reserves {@code credits} for the user, or refuses with the wait until they would fit. */
    synchronized Decision reserve(UUID user, int credits) {
        long now = clock.millis();
        for (Charge charge : lastDay) {
            charge.at = Math.min(charge.at, now); // a clock set back must not lengthen the window
        }
        lastDay.removeIf(charge -> charge.at <= now - DAY);
        reported = Math.min(reported, reached());
        Wait everyone = wait(null, credits, dailyBudget, now);
        Wait mine = wait(user, credits, perUserPerDay, now);
        // Whoever has to wait longer answers, so that a retry is not refused again at once.
        if (everyone.millis > 0 && everyone.millis >= mine.millis) {
            return new Decision(null, new Refusal(true, seconds(everyone.millis)));
        }
        if (mine.millis > 0) {
            return new Decision(null, new Refusal(false, seconds(mine.millis)));
        }
        Charge charge = new Charge(user, now, credits);
        lastDay.addLast(charge);
        report();
        return new Decision(charge, null);
    }

    private record Wait(long millis) {
    }

    /** Milliseconds until {@code credits} more fit in the window; 0 when they fit now. */
    private Wait wait(UUID user, int credits, int limit, long now) {
        long used = 0;
        for (Charge charge : lastDay) {
            if (user == null || charge.user.equals(user)) {
                used += charge.credits;
            }
        }
        long excess = used + credits - limit;
        if (excess <= 0) {
            return new Wait(0);
        }
        for (Charge charge : lastDay) {
            if (user == null || charge.user.equals(user)) {
                excess -= charge.credits;
                if (excess <= 0) {
                    return new Wait(Math.max(1, charge.at + DAY - now));
                }
            }
        }
        return new Wait(DAY);
    }

    /**
     * The generation is over: it cost {@code credits} in the end (0 when nothing was sent). May be more than was
     * reserved.
     */
    synchronized void settle(Charge charge, int credits) {
        if (credits <= 0) {
            lastDay.remove(charge);
            return;
        }
        charge.credits = credits;
        report();
    }

    synchronized long spent() {
        return lastDay.stream().mapToLong(charge -> charge.credits).sum();
    }

    synchronized long spent(UUID user) {
        return lastDay.stream().filter(charge -> charge.user.equals(user)).mapToLong(charge -> charge.credits).sum();
    }

    synchronized int tracked() {
        return lastDay.size();
    }

    private static long seconds(long millis) {
        return Math.max(1, (Math.min(millis, DAY) + 999) / 1000);
    }

    private int reached() {
        long spent = spent();
        int reached = 0;
        for (int percent : BUDGET_ALERTS) {
            if (spent * 100 >= (long) dailyBudget * percent) {
                reached = percent;
            }
        }
        return reached;
    }

    /** Once each time the use rises past 50, 80 and 100 percent. Numbers only. */
    private void report() {
        int reached = reached();
        if (reached > reported) {
            log.warn("Candidate retrieval has used {}% of its daily credits ({} of {} in 24 hours)", reached, spent(),
                    dailyBudget);
            reported = reached;
        }
    }
}
