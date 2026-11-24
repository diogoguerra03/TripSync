package com.tripsync.auth;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Local limits applied BEFORE every outbound Supabase verification (see {@link EmailVerificationThrottle}).
 * All counters are per application instance: with N instances the effective limits are N times these values
 * (no shared store; revisit with a shared limiter if the backend is scaled out).
 *
 * <ul>
 *   <li>{@code perUserPerMinute} (default 30): verification attempts per JWT subject within a sliding minute;</li>
 *   <li>{@code maxTrackedUsers} (default 10000): size bound of the per-user state (least recently used users are
 *       evicted, which only resets THEIR budget);</li>
 *   <li>{@code globalConcurrent} (default 20): verifications in flight at the same time;</li>
 *   <li>{@code globalPerMinute} (default 120): verification attempts of all users within a sliding minute.</li>
 * </ul>
 * Properties: {@code tripsync.auth.email-verification.throttle.*}. {@link #validate()} (called at startup) rejects
 * values outside these bounds: per-user-per-minute 1..300, max-tracked-users 100..100000, global-concurrent 1..200,
 * global-per-minute 1..10000, per-user-per-minute not above global-per-minute, and the worst-case number of stored
 * timestamps {@code perUserPerMinute * maxTrackedUsers} at most {@value #MAX_TOTAL_TIMESTAMPS}.
 *
 * <p>Memory at that ceiling: each timestamp is a boxed {@code Long} in an {@code ArrayDeque} (about 16 bytes for the
 * object plus 4 to 8 for the array slot, up to 2x slack for array growth), so roughly 24 to 48 bytes each: about 25 to
 * 50 MB worst case, plus a small fixed overhead per tracked user. The defaults (30 x 10000 = 300000) stay well below.
 */
@ConfigurationProperties("tripsync.auth.email-verification.throttle")
public record EmailVerificationThrottleProperties(
        Integer perUserPerMinute, Integer maxTrackedUsers, Integer globalConcurrent, Integer globalPerMinute) {

    static final int MAX_PER_USER = 300;
    static final int MIN_TRACKED_USERS = 100;
    static final int MAX_TRACKED_USERS = 100_000;
    static final int MAX_CONCURRENT = 200;
    static final int MAX_GLOBAL_PER_MINUTE = 10_000;
    /** Ceiling of {@code perUserPerMinute * maxTrackedUsers} (worst-case stored per-user timestamps). */
    static final long MAX_TOTAL_TIMESTAMPS = 1_000_000L;

    public EmailVerificationThrottleProperties {
        perUserPerMinute = perUserPerMinute == null ? 30 : perUserPerMinute;
        maxTrackedUsers = maxTrackedUsers == null ? 10_000 : maxTrackedUsers;
        globalConcurrent = globalConcurrent == null ? 20 : globalConcurrent;
        globalPerMinute = globalPerMinute == null ? 120 : globalPerMinute;
    }

    void validate() {
        check(perUserPerMinute, 1, MAX_PER_USER, "per-user-per-minute");
        check(maxTrackedUsers, MIN_TRACKED_USERS, MAX_TRACKED_USERS, "max-tracked-users");
        check(globalConcurrent, 1, MAX_CONCURRENT, "global-concurrent");
        check(globalPerMinute, 1, MAX_GLOBAL_PER_MINUTE, "global-per-minute");
        if (perUserPerMinute > globalPerMinute) {
            throw new IllegalStateException("tripsync.auth.email-verification.throttle.per-user-per-minute must not "
                    + "exceed global-per-minute");
        }
        if ((long) perUserPerMinute * maxTrackedUsers > MAX_TOTAL_TIMESTAMPS) {
            throw new IllegalStateException("tripsync.auth.email-verification.throttle.per-user-per-minute multiplied "
                    + "by max-tracked-users must not exceed " + MAX_TOTAL_TIMESTAMPS);
        }
    }

    private static void check(int value, int min, int max, String name) {
        if (value < min || value > max) {
            throw new IllegalStateException("tripsync.auth.email-verification.throttle." + name
                    + " must be between " + min + " and " + max);
        }
    }
}
