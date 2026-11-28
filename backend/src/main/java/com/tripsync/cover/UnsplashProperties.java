package com.tripsync.cover;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings of the cover photographs. {@code accessKey} (env UNSPLASH_ACCESS_KEY) is a secret of the backend: it is
 * sent only in the Authorization header to the provider and is never returned, logged or part of an error. The
 * provider's address is deliberately not a setting.
 *
 * <p>{@code requestTimeout} is the overall deadline of one provider call, headers and body; {@code connectTimeout}
 * additionally bounds establishing the connection. The limits count provider attempts, in memory and per instance:
 * see {@link CoverThrottle}.
 */
@ConfigurationProperties("tripsync.unsplash")
public record UnsplashProperties(
        String accessKey, Duration connectTimeout, Duration requestTimeout, Integer maxResponseBytes,
        Integer globalPerHour, Integer searchCeiling, Integer perUserPerHour, Integer perUserPerMinute,
        Integer concurrent) {

    private static final Duration MIN_TIMEOUT = Duration.ofMillis(100);
    private static final Duration MAX_TIMEOUT = Duration.ofSeconds(10);

    public UnsplashProperties {
        accessKey = accessKey == null ? "" : accessKey.strip();
        connectTimeout = connectTimeout == null ? Duration.ofSeconds(2) : connectTimeout;
        requestTimeout = requestTimeout == null ? Duration.ofSeconds(4) : requestTimeout;
        maxResponseBytes = maxResponseBytes == null ? 512 * 1024 : maxResponseBytes;
        globalPerHour = globalPerHour == null ? 45 : globalPerHour;
        searchCeiling = searchCeiling == null ? 41 : searchCeiling;
        perUserPerHour = perUserPerHour == null ? 20 : perUserPerHour;
        perUserPerMinute = perUserPerMinute == null ? 8 : perUserPerMinute;
        concurrent = concurrent == null ? 2 : concurrent;
    }

    /** False for a blank value and for a placeholder, which would only spend requests on 401s. */
    boolean hasKey() {
        return !accessKey.isEmpty() && !accessKey.contains("replace_me");
    }

    /** Startup validation. A missing key is allowed in every profile: cover search and choice are unavailable. */
    void validate() {
        timeout(connectTimeout, "connect-timeout");
        timeout(requestTimeout, "request-timeout");
        range(maxResponseBytes, 1024, 2 * 1024 * 1024, "max-response-bytes");
        // A choice reserves two requests at once, so no limit on requests may be below two.
        range(globalPerHour, 2, 5000, "global-per-hour");
        range(searchCeiling, 1, globalPerHour, "search-ceiling");
        range(perUserPerHour, 2, 5000, "per-user-per-hour");
        range(perUserPerMinute, 2, 300, "per-user-per-minute");
        range(concurrent, 1, 20, "concurrent");
    }

    private static void timeout(Duration value, String name) {
        if (value.compareTo(MIN_TIMEOUT) < 0 || value.compareTo(MAX_TIMEOUT) > 0) {
            throw new IllegalStateException("tripsync.unsplash." + name + " must be between "
                    + MIN_TIMEOUT.toMillis() + "ms and " + MAX_TIMEOUT.toSeconds() + "s");
        }
    }

    private static void range(int value, int min, int max, String name) {
        if (value < min || value > max) {
            throw new IllegalStateException("tripsync.unsplash." + name + " must be between " + min + " and " + max);
        }
    }

    /** Never print the key. */
    @Override
    public String toString() {
        return "UnsplashProperties[accessKey=" + (hasKey() ? "***" : "<unset>") + ", connectTimeout="
                + connectTimeout + ", requestTimeout=" + requestTimeout + ", maxResponseBytes=" + maxResponseBytes
                + ", globalPerHour=" + globalPerHour + ", searchCeiling=" + searchCeiling + ", perUserPerHour="
                + perUserPerHour + ", perUserPerMinute=" + perUserPerMinute + ", concurrent=" + concurrent + "]";
    }
}
