package com.tripsync.routing;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Routing's limits, in the provider's CREDITS: a route costs one, and one more for each further 500 km. Credits are
 * charged before the call from an estimate, corrected when the length is known, and given back only when no call was
 * made (a failed call may have been charged). Sliding windows, in memory and per instance: not a spending cap.
 */
final class RoutingThrottle {

    private static final Logger log = LoggerFactory.getLogger(RoutingThrottle.class);

    private static final long MINUTE = 60_000;
    private static final long DAY = Duration.ofDays(1).toMillis();
    private static final int[] BUDGET_ALERTS = {50, 80, 100};
    static final long METERS_PER_CREDIT = 500_000;

    static int creditsFor(double meters) {
        return meters <= METERS_PER_CREDIT ? 1 : 1 + (int) Math.floor(meters / METERS_PER_CREDIT);
    }

    /** Why a charge was refused, and for how long. */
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

    private record Request(long at, UUID user) {
    }

    private final Clock clock;
    private final int requestsPerMinute;
    private final int creditsPerMinute;
    private final int creditsPerDay;
    private final int dailyBudget;
    private final ArrayDeque<Charge> lastDay = new ArrayDeque<>();
    private final ArrayDeque<Request> lastMinute = new ArrayDeque<>();
    private int reported;

    RoutingThrottle(RoutingProperties properties, Clock clock) {
        this.clock = clock;
        this.requestsPerMinute = properties.perUserRequestsPerMinute();
        this.creditsPerMinute = properties.perUserCreditsPerMinute();
        this.creditsPerDay = properties.perUserCreditsPerDay();
        this.dailyBudget = properties.dailyBudget();
    }

    /** Counts one route request of the user: 0 when admitted, otherwise how many seconds to wait. */
    synchronized long admitRequest(UUID user) {
        long now = clock.millis();
        lastMinute.removeIf(r -> r.at() <= now - MINUTE || r.at() > now + MINUTE);
        int mine = 0;
        long oldest = now;
        for (Request request : lastMinute) {
            if (request.user().equals(user)) {
                mine++;
                oldest = Math.min(oldest, request.at());
            }
        }
        if (mine >= requestsPerMinute) {
            return seconds(oldest + MINUTE, now, MINUTE);
        }
        lastMinute.addLast(new Request(now, user));
        return 0;
    }

    synchronized Decision charge(UUID user, int credits) {
        long now = clock.millis();
        for (Charge charge : lastDay) {
            charge.at = Math.min(charge.at, now); // a clock set back must not lengthen a window
        }
        lastDay.removeIf(c -> c.at <= now - DAY);
        reported = Math.min(reported, reached());
        long total = 0;
        long mineDay = 0;
        long mineMinute = 0;
        long oldest = now;
        long oldestMine = now;
        long oldestMineMinute = now;
        for (Charge charge : lastDay) {
            total += charge.credits;
            oldest = Math.min(oldest, charge.at);
            if (charge.user.equals(user)) {
                mineDay += charge.credits;
                oldestMine = Math.min(oldestMine, charge.at);
                if (charge.at > now - MINUTE) {
                    mineMinute += charge.credits;
                    oldestMineMinute = Math.min(oldestMineMinute, charge.at);
                }
            }
        }
        // The wait is until the oldest charge of the window ages out: enough for one credit, perhaps not for more.
        if (total + credits > dailyBudget) {
            return new Decision(null, new Refusal(true, seconds(oldest + DAY, now, DAY)));
        }
        if (mineDay + credits > creditsPerDay) {
            return new Decision(null, new Refusal(false, seconds(oldestMine + DAY, now, DAY)));
        }
        if (mineMinute + credits > creditsPerMinute) {
            return new Decision(null, new Refusal(false, seconds(oldestMineMinute + MINUTE, now, MINUTE)));
        }
        Charge charge = new Charge(user, now, credits);
        lastDay.addLast(charge);
        report();
        return new Decision(charge, null);
    }

    /** What the route really cost, which may be more than the limits would have admitted. */
    synchronized void settle(Charge charge, int credits) {
        charge.credits = credits;
        report();
    }

    /** Only for a charge whose request was never sent. */
    synchronized void refund(Charge charge) {
        lastDay.remove(charge);
    }

    synchronized long spentToday() {
        return lastDay.stream().mapToLong(c -> c.credits).sum();
    }

    private static long seconds(long at, long now, long window) {
        return Math.max(1, (Math.max(0, Math.min(at - now, window)) + 999) / 1000);
    }

    private int reached() {
        long spent = spentToday();
        int reached = 0;
        for (int percent : BUDGET_ALERTS) {
            if (spent * 100 >= (long) dailyBudget * percent) {
                reached = percent;
            }
        }
        return reached;
    }

    private void report() {
        int reached = reached();
        if (reached > reported) {
            log.warn("Routing has used {}% of its daily budget of {} credits", reached, dailyBudget);
            reported = reached;
        }
    }
}
