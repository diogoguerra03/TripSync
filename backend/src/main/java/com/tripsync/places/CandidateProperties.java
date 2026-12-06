package com.tripsync.places;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings of candidate retrieval ({@code tripsync.candidates.*}). Off unless {@code enabled} AND there is a key.
 * {@code apiKey} (by default the one of place search, env GEOAPIFY_API_KEY) is a secret of the backend: it is never
 * returned, logged or part of an error. The provider's addresses are deliberately not settings.
 *
 * <p>The credit limits count the provider's credits: a geocoding request is one, a Places request one for every 20
 * places asked for. They are in memory and per instance: they reset on restart and N instances allow N times as
 * much, so they are NOT a guaranteed spending cap. {@code dailyBudget} is planning's share of the key's daily
 * credits, to be added to those of place search and routing (see RoutingProperties.validate).
 */
@ConfigurationProperties("tripsync.candidates")
public record CandidateProperties(
        Boolean enabled, String apiKey, Duration connectTimeout, Duration requestTimeout, Duration generationDeadline,
        Integer maxResponseBytes, Integer radiusMeters, Integer maxPerInterest, Integer placesBudget,
        Integer maxCandidates, Integer dailyBudget, Integer perUserCreditsPerDay, Integer concurrentGenerations,
        Duration destinationCacheTtl, Integer destinationCacheEntries) {

    /** The most interests one request may choose. */
    public static final int MAX_INTERESTS = 5;
    /** The provider's price: one credit for every 20 places. */
    public static final int PLACES_PER_CREDIT = CandidateProvider.PLACES_PER_CREDIT;

    public CandidateProperties {
        enabled = enabled != null && enabled;
        apiKey = apiKey == null ? "" : apiKey.strip();
        connectTimeout = connectTimeout == null ? Duration.ofSeconds(2) : connectTimeout;
        requestTimeout = requestTimeout == null ? Duration.ofSeconds(5) : requestTimeout;
        generationDeadline = generationDeadline == null ? Duration.ofSeconds(20) : generationDeadline;
        maxResponseBytes = maxResponseBytes == null ? 256 * 1024 : maxResponseBytes;
        radiusMeters = radiusMeters == null ? 8_000 : radiusMeters;
        maxPerInterest = maxPerInterest == null ? 40 : maxPerInterest;
        placesBudget = placesBudget == null ? 80 : placesBudget;
        maxCandidates = maxCandidates == null ? 60 : maxCandidates;
        dailyBudget = dailyBudget == null ? 300 : dailyBudget;
        perUserCreditsPerDay = perUserCreditsPerDay == null ? 30 : perUserCreditsPerDay;
        concurrentGenerations = concurrentGenerations == null ? 2 : concurrentGenerations;
        destinationCacheTtl = destinationCacheTtl == null ? Duration.ofHours(24) : destinationCacheTtl;
        destinationCacheEntries = destinationCacheEntries == null ? 500 : destinationCacheEntries;
    }

    /** False for a blank value and for a placeholder. */
    boolean hasKey() {
        return !apiKey.isEmpty() && !apiKey.contains("replace_me");
    }

    /**
     * How many places to ask for per interest when {@code interests} were chosen: the share of {@code placesBudget}
     * rounded down to a whole credit, at least one credit's worth and at most {@code maxPerInterest}.
     */
    public int perInterestLimit(int interests) {
        int share = placesBudget / Math.max(1, interests);
        int limit = Math.min(maxPerInterest, share / PLACES_PER_CREDIT * PLACES_PER_CREDIT);
        return Math.max(PLACES_PER_CREDIT, limit);
    }

    /** The credits of a Places request asking for {@code limit} places. */
    public static int creditsFor(int limit) {
        return Math.max(1, (limit + PLACES_PER_CREDIT - 1) / PLACES_PER_CREDIT);
    }

    /** The most one generation can cost: the destination search (when not cached) and every Places request. */
    public int worstCaseCredits(int interests, boolean destinationKnown) {
        return (destinationKnown ? 0 : 1) + interests * creditsFor(perInterestLimit(interests));
    }

    /** The largest worst case over every number of interests. */
    public int largestWorstCase() {
        int largest = 0;
        for (int n = 1; n <= MAX_INTERESTS; n++) {
            largest = Math.max(largest, worstCaseCredits(n, false));
        }
        return largest;
    }

    /** Startup validation, whether or not the feature is on. */
    void validate() {
        duration(connectTimeout, 100, 10_000, "connect-timeout");
        duration(requestTimeout, 100, 10_000, "request-timeout");
        duration(generationDeadline, 1_000, 60_000, "generation-deadline");
        duration(destinationCacheTtl, 1_000, Duration.ofHours(24).toMillis(), "destination-cache-ttl");
        range(maxResponseBytes, 1024, 1024 * 1024, "max-response-bytes");
        range(radiusMeters, 500, 50_000, "radius-meters");
        range(maxPerInterest, PLACES_PER_CREDIT, 100, "max-per-interest");
        range(placesBudget, PLACES_PER_CREDIT, 200, "places-budget");
        range(maxCandidates, 10, 200, "max-candidates");
        range(dailyBudget, 1, 100_000, "daily-budget");
        range(perUserCreditsPerDay, 1, 100_000, "per-user-credits-per-day");
        range(concurrentGenerations, 1, 20, "concurrent-generations");
        range(destinationCacheEntries, 1, 10_000, "destination-cache-entries");
        if (requestTimeout.compareTo(generationDeadline) > 0) {
            throw invalid("request-timeout", "must not be longer than generation-deadline");
        }
        if (perUserCreditsPerDay > dailyBudget) {
            throw invalid("per-user-credits-per-day", "must not exceed daily-budget");
        }
        // Otherwise the largest generation could never be admitted, whatever the load.
        if (perUserCreditsPerDay < largestWorstCase()) {
            throw invalid("per-user-credits-per-day", "must be at least " + largestWorstCase()
                    + ", the worst case of one generation");
        }
        if (dailyBudget < largestWorstCase()) {
            throw invalid("daily-budget", "must be at least " + largestWorstCase() + ", the worst case of one generation");
        }
    }

    private static void duration(Duration value, long minMillis, long maxMillis, String name) {
        if (value.compareTo(Duration.ofMillis(minMillis)) < 0 || value.compareTo(Duration.ofMillis(maxMillis)) > 0) {
            throw invalid(name, "must be between " + minMillis + "ms and " + maxMillis + "ms");
        }
    }

    private static void range(long value, long min, long max, String name) {
        if (value < min || value > max) {
            throw invalid(name, "must be between " + min + " and " + max);
        }
    }

    private static IllegalStateException invalid(String name, String rule) {
        return new IllegalStateException("tripsync.candidates." + name + " " + rule);
    }

    /** Never print the key. */
    @Override
    public String toString() {
        return "CandidateProperties[enabled=" + enabled + ", apiKey=" + (hasKey() ? "***" : "<unset>")
                + ", radiusMeters=" + radiusMeters + ", dailyBudget=" + dailyBudget + ", perUserCreditsPerDay="
                + perUserCreditsPerDay + "]";
    }
}
