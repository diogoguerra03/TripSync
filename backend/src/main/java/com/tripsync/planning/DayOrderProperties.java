package com.tripsync.planning;

import org.springframework.boot.context.properties.ConfigurationProperties;

/** {@code tripsync.day-order.*}: limits of {@link DayOrderThrottle}; see application.yml. A null takes the default. */
@ConfigurationProperties("tripsync.day-order")
record DayOrderProperties(Integer perUserPerMinute, Integer concurrent, Integer maxTrackedUsers) {

    DayOrderProperties {
        perUserPerMinute = perUserPerMinute == null ? 30 : perUserPerMinute;
        concurrent = concurrent == null ? 4 : concurrent;
        maxTrackedUsers = maxTrackedUsers == null ? 10_000 : maxTrackedUsers;
    }

    void validate() {
        check(perUserPerMinute, 1, 300, "per-user-per-minute");
        check(concurrent, 1, 100, "concurrent");
        check(maxTrackedUsers, 100, 100_000, "max-tracked-users");
        if ((long) perUserPerMinute * maxTrackedUsers > 1_000_000) {
            throw new IllegalStateException(
                    "tripsync.day-order.per-user-per-minute multiplied by max-tracked-users must not exceed 1000000");
        }
    }

    private static void check(int value, int min, int max, String name) {
        if (value < min || value > max) {
            throw new IllegalStateException("tripsync.day-order." + name + " must be between " + min + " and " + max);
        }
    }
}
