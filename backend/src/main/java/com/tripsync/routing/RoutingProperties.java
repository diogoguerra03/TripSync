package com.tripsync.routing;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** {@code tripsync.routing.*}; see application.yml. A null takes the default. */
@ConfigurationProperties("tripsync.routing")
public record RoutingProperties(
        String apiKey, Duration connectTimeout, Duration requestTimeout, Duration requestDeadline,
        Integer maxResponseBytes, Integer perUserRequestsPerMinute, Integer perUserCreditsPerMinute,
        Integer perUserCreditsPerDay, Integer dailyBudget, Integer planDailyCredits, Integer reserveCredits,
        Integer concurrentRequests, Duration cacheTtl, Integer cacheMaxEntries, Integer cacheMaxPoints,
        Integer maxWalkMeters, Integer maxDriveMeters) {

    public RoutingProperties {
        apiKey = apiKey == null ? "" : apiKey.strip();
        connectTimeout = connectTimeout == null ? Duration.ofSeconds(2) : connectTimeout;
        requestTimeout = requestTimeout == null ? Duration.ofSeconds(5) : requestTimeout;
        requestDeadline = requestDeadline == null ? Duration.ofSeconds(12) : requestDeadline;
        maxResponseBytes = maxResponseBytes == null ? 2 * 1024 * 1024 : maxResponseBytes;
        perUserRequestsPerMinute = perUserRequestsPerMinute == null ? 20 : perUserRequestsPerMinute;
        perUserCreditsPerMinute = perUserCreditsPerMinute == null ? 40 : perUserCreditsPerMinute;
        perUserCreditsPerDay = perUserCreditsPerDay == null ? 200 : perUserCreditsPerDay;
        dailyBudget = dailyBudget == null ? 1100 : dailyBudget;
        planDailyCredits = planDailyCredits == null ? 3000 : planDailyCredits;
        reserveCredits = reserveCredits == null ? 300 : reserveCredits;
        concurrentRequests = concurrentRequests == null ? 8 : concurrentRequests;
        cacheTtl = cacheTtl == null ? Duration.ofHours(24) : cacheTtl;
        cacheMaxEntries = cacheMaxEntries == null ? 2000 : cacheMaxEntries;
        cacheMaxPoints = cacheMaxPoints == null ? 400_000 : cacheMaxPoints;
        maxWalkMeters = maxWalkMeters == null ? 30_000 : maxWalkMeters;
        maxDriveMeters = maxDriveMeters == null ? 1_500_000 : maxDriveMeters;
    }

    boolean hasKey() {
        return !apiKey.isEmpty() && !apiKey.contains("replace_me");
    }

    /** As {@link #validate(int, int)} for a key that planning does not spend. */
    void validate(int searchDailyBudget) {
        validate(searchDailyBudget, 0);
    }

    /**
     * @param searchDailyBudget what place search may spend of the same key in a day
     * @param planningDailyBudget what candidate retrieval may spend of it
     */
    void validate(int searchDailyBudget, int planningDailyBudget) {
        duration(connectTimeout, 100, 10_000, "connect-timeout");
        duration(requestTimeout, 100, 10_000, "request-timeout");
        duration(requestDeadline, 1_000, 30_000, "request-deadline");
        duration(cacheTtl, 1_000, Duration.ofHours(24).toMillis(), "cache-ttl");
        range(maxResponseBytes, 1024, 8 * 1024 * 1024, "max-response-bytes");
        range(perUserRequestsPerMinute, 1, 300, "per-user-requests-per-minute");
        range(perUserCreditsPerMinute, 1, 1000, "per-user-credits-per-minute");
        range(perUserCreditsPerDay, 1, 100_000, "per-user-credits-per-day");
        range(dailyBudget, 1, 100_000, "daily-budget");
        range(planDailyCredits, 1, 10_000_000, "plan-daily-credits");
        range(reserveCredits, 0, 10_000_000, "reserve-credits");
        range(concurrentRequests, 1, 100, "concurrent-requests");
        range(cacheMaxEntries, 1, 100_000, "cache-max-entries");
        range(cacheMaxPoints, GeoapifyRoutes.MAX_POINTS, 5_000_000, "cache-max-points");
        range(maxWalkMeters, 1, 200_000, "max-walk-meters");
        range(maxDriveMeters, 1, 20_000_000, "max-drive-meters");
        if ((long) searchDailyBudget + dailyBudget + planningDailyBudget + reserveCredits > planDailyCredits) {
            throw new IllegalStateException("tripsync.places.daily-budget + tripsync.routing.daily-budget + "
                    + "tripsync.candidates.daily-budget + tripsync.routing.reserve-credits must not exceed "
                    + "tripsync.routing.plan-daily-credits");
        }
    }

    private static void duration(Duration value, long minMillis, long maxMillis, String name) {
        if (value.compareTo(Duration.ofMillis(minMillis)) < 0 || value.compareTo(Duration.ofMillis(maxMillis)) > 0) {
            throw new IllegalStateException("tripsync.routing." + name + " must be between " + minMillis + "ms and "
                    + maxMillis + "ms");
        }
    }

    private static void range(int value, int min, int max, String name) {
        if (value < min || value > max) {
            throw new IllegalStateException("tripsync.routing." + name + " must be between " + min + " and " + max);
        }
    }

    @Override
    public String toString() {
        return "RoutingProperties[apiKey=" + (hasKey() ? "***" : "<unset>") + ", dailyBudget=" + dailyBudget + "]";
    }
}
