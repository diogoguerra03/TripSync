package com.tripsync.user;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Limits of {@link UsernameThrottle}, per application instance (N instances allow N times these values).
 * Properties: {@code tripsync.username.throttle.*}. {@link #validate()} (called at startup) enforces: per-user
 * 1..300, max-tracked-users 100..100000, global 1..10000, per-user not above global, and the worst-case stored
 * timestamps {@code perUserPerMinute * maxTrackedUsers} at most {@value #MAX_TOTAL_TIMESTAMPS} (same memory
 * reasoning as the email-verification throttle). Defaults: 20 per user per minute, 300 globally per minute,
 * 10000 tracked users.
 */
@ConfigurationProperties("tripsync.username.throttle")
public record UsernameThrottleProperties(Integer perUserPerMinute, Integer maxTrackedUsers, Integer globalPerMinute) {

    static final int MAX_PER_USER = 300;
    static final int MIN_TRACKED_USERS = 100;
    static final int MAX_TRACKED_USERS = 100_000;
    static final int MAX_GLOBAL_PER_MINUTE = 10_000;
    static final long MAX_TOTAL_TIMESTAMPS = 1_000_000L;

    public UsernameThrottleProperties {
        perUserPerMinute = perUserPerMinute == null ? 20 : perUserPerMinute;
        maxTrackedUsers = maxTrackedUsers == null ? 10_000 : maxTrackedUsers;
        globalPerMinute = globalPerMinute == null ? 300 : globalPerMinute;
    }

    void validate() {
        check(perUserPerMinute, 1, MAX_PER_USER, "per-user-per-minute");
        check(maxTrackedUsers, MIN_TRACKED_USERS, MAX_TRACKED_USERS, "max-tracked-users");
        check(globalPerMinute, 1, MAX_GLOBAL_PER_MINUTE, "global-per-minute");
        if (perUserPerMinute > globalPerMinute) {
            throw new IllegalStateException("tripsync.username.throttle.per-user-per-minute must not exceed global-per-minute");
        }
        if ((long) perUserPerMinute * maxTrackedUsers > MAX_TOTAL_TIMESTAMPS) {
            throw new IllegalStateException("tripsync.username.throttle.per-user-per-minute multiplied by "
                    + "max-tracked-users must not exceed " + MAX_TOTAL_TIMESTAMPS);
        }
    }

    private static void check(int value, int min, int max, String name) {
        if (value < min || value > max) {
            throw new IllegalStateException("tripsync.username.throttle." + name + " must be between " + min + " and " + max);
        }
    }
}
