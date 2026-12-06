package com.tripsync.places;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings of the place search. {@code apiKey} (env GEOAPIFY_API_KEY) is a secret of the backend: it is never
 * returned, logged or part of an error. The provider's address is deliberately not a setting.
 *
 * <p>{@code requestTimeout} is the overall deadline of one provider call, headers and body; {@code connectTimeout}
 * additionally bounds establishing the connection. The limits count outbound provider requests (one credit each),
 * in memory and per instance: see {@link PlaceSearchThrottle}.
 */
@ConfigurationProperties("tripsync.places")
public record PlaceSearchProperties(
        String apiKey, Duration connectTimeout, Duration requestTimeout, Integer maxResponseBytes,
        Integer perUserPerMinute, Integer perUserPerDay, Integer globalPerSecond, Integer globalConcurrent,
        Integer dailyBudget) {

    private static final Duration MIN_TIMEOUT = Duration.ofMillis(100);
    private static final Duration MAX_TIMEOUT = Duration.ofSeconds(10);

    public PlaceSearchProperties {
        apiKey = apiKey == null ? "" : apiKey.strip();
        connectTimeout = connectTimeout == null ? Duration.ofSeconds(2) : connectTimeout;
        requestTimeout = requestTimeout == null ? Duration.ofSeconds(4) : requestTimeout;
        maxResponseBytes = maxResponseBytes == null ? 64 * 1024 : maxResponseBytes;
        perUserPerMinute = perUserPerMinute == null ? 30 : perUserPerMinute;
        perUserPerDay = perUserPerDay == null ? 200 : perUserPerDay;
        globalPerSecond = globalPerSecond == null ? 4 : globalPerSecond;
        globalConcurrent = globalConcurrent == null ? 4 : globalConcurrent;
        dailyBudget = dailyBudget == null ? 1300 : dailyBudget;
    }

    /** False for a blank value and for the placeholder of .env.example, which would only spend requests on 401s. */
    boolean hasKey() {
        return !apiKey.isEmpty() && !apiKey.contains("replace_me");
    }

    /** Startup validation. A missing key is allowed in every profile: search is then unavailable. */
    void validate() {
        timeout(connectTimeout, "connect-timeout");
        timeout(requestTimeout, "request-timeout");
        range(maxResponseBytes, 1024, 1024 * 1024, "max-response-bytes");
        range(perUserPerMinute, 1, 300, "per-user-per-minute");
        range(perUserPerDay, 1, 100_000, "per-user-per-day");
        range(globalPerSecond, 1, 100, "global-per-second");
        range(globalConcurrent, 1, 100, "global-concurrent");
        range(dailyBudget, 1, 100_000, "daily-budget");
    }

    private static void timeout(Duration value, String name) {
        if (value.compareTo(MIN_TIMEOUT) < 0 || value.compareTo(MAX_TIMEOUT) > 0) {
            throw new IllegalStateException("tripsync.places." + name + " must be between "
                    + MIN_TIMEOUT.toMillis() + "ms and " + MAX_TIMEOUT.toSeconds() + "s");
        }
    }

    private static void range(int value, int min, int max, String name) {
        if (value < min || value > max) {
            throw new IllegalStateException("tripsync.places." + name + " must be between " + min + " and " + max);
        }
    }

    /** Never print the key. */
    @Override
    public String toString() {
        return "PlaceSearchProperties[apiKey=" + (hasKey() ? "***" : "<unset>") + ", connectTimeout="
                + connectTimeout + ", requestTimeout=" + requestTimeout + ", maxResponseBytes=" + maxResponseBytes
                + ", perUserPerMinute=" + perUserPerMinute + ", perUserPerDay=" + perUserPerDay
                + ", globalPerSecond=" + globalPerSecond + ", globalConcurrent=" + globalConcurrent
                + ", dailyBudget=" + dailyBudget + "]";
    }
}
