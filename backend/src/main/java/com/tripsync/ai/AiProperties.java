package com.tripsync.ai;

import java.time.Duration;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings of the AI provider. Off unless {@code enabled} is set AND there is a key. {@code apiKey} (env
 * GOOGLE_GEMINI_API_KEY) is a secret of the backend: it is never returned, logged or part of an error. The provider's
 * address is deliberately not a setting.
 *
 * <p>The limits are in memory and per instance: they reset on restart and N instances allow N times as much, so they
 * are NOT a spending cap. See {@link AiBudget}.
 */
@ConfigurationProperties("tripsync.ai")
public record AiProperties(
        Boolean enabled, String apiKey, String model, String thinkingLevel, Duration connectTimeout,
        Duration requestTimeout, Integer maxRequestBytes, Integer maxResponseBytes, Integer maxOutputTokens,
        Integer perUserPerMinute, Integer perUserPerDay, Integer globalPerMinute, Integer globalPerDay,
        Integer perUserConcurrent, Integer globalConcurrent, Long perUserTokensPerDay, Long globalTokensPerDay) {

    static final String DEFAULT_MODEL = "gemini-3.5-flash-lite";

    private static final Pattern MODEL = Pattern.compile("[a-z0-9][a-z0-9.\\-]{0,63}");
    private static final Set<String> THINKING_LEVELS = Set.of("", "minimal", "low", "medium", "high");

    public AiProperties {
        enabled = enabled != null && enabled;
        apiKey = apiKey == null ? "" : apiKey.strip();
        model = model == null || model.isBlank() ? DEFAULT_MODEL : model.strip();
        thinkingLevel = thinkingLevel == null ? "minimal" : thinkingLevel.strip();
        connectTimeout = connectTimeout == null ? Duration.ofSeconds(2) : connectTimeout;
        requestTimeout = requestTimeout == null ? Duration.ofSeconds(45) : requestTimeout;
        maxRequestBytes = maxRequestBytes == null ? 32 * 1024 : maxRequestBytes;
        maxResponseBytes = maxResponseBytes == null ? 128 * 1024 : maxResponseBytes;
        maxOutputTokens = maxOutputTokens == null ? 4096 : maxOutputTokens;
        perUserPerMinute = perUserPerMinute == null ? 2 : perUserPerMinute;
        perUserPerDay = perUserPerDay == null ? 5 : perUserPerDay;
        globalPerMinute = globalPerMinute == null ? 10 : globalPerMinute;
        globalPerDay = globalPerDay == null ? 50 : globalPerDay;
        perUserConcurrent = perUserConcurrent == null ? 1 : perUserConcurrent;
        globalConcurrent = globalConcurrent == null ? 2 : globalConcurrent;
        perUserTokensPerDay = perUserTokensPerDay == null ? 100_000L : perUserTokensPerDay;
        globalTokensPerDay = globalTokensPerDay == null ? 300_000L : globalTokensPerDay;
    }

    /** False for a blank value and for a placeholder. */
    boolean hasKey() {
        return !apiKey.isEmpty() && !apiKey.contains("replace_me");
    }

    /** Startup validation, whether or not the feature is on. */
    void validate() {
        if (!MODEL.matcher(model).matches()) {
            throw invalid("model", "must be a model id: lowercase letters, digits, dots and hyphens");
        }
        if (!THINKING_LEVELS.contains(thinkingLevel)) {
            throw invalid("thinking-level", "must be minimal, low, medium, high or blank");
        }
        timeout(connectTimeout, Duration.ofSeconds(10), "connect-timeout");
        timeout(requestTimeout, Duration.ofSeconds(60), "request-timeout");
        range(maxRequestBytes, 1024, 128 * 1024, "max-request-bytes");
        range(maxResponseBytes, 1024, 1024 * 1024, "max-response-bytes");
        range(maxOutputTokens, 64, 16_384, "max-output-tokens");
        range(perUserPerMinute, 1, 60, "per-user-per-minute");
        range(perUserPerDay, 1, 1000, "per-user-per-day");
        range(globalPerMinute, 1, 600, "global-per-minute");
        range(globalPerDay, 1, 10_000, "global-per-day");
        range(perUserConcurrent, 1, 10, "per-user-concurrent");
        range(globalConcurrent, 1, 50, "global-concurrent");
        range(perUserTokensPerDay, 1, 100_000_000, "per-user-tokens-per-day");
        range(globalTokensPerDay, 1, 1_000_000_000, "global-tokens-per-day");
        // Otherwise the largest allowed request could never be made.
        long largest = (long) maxRequestBytes + maxOutputTokens;
        if (perUserTokensPerDay < largest || globalTokensPerDay < perUserTokensPerDay) {
            throw invalid("per-user-tokens-per-day", "must be at least max-request-bytes + max-output-tokens ("
                    + largest + ") and at most global-tokens-per-day");
        }
    }

    private static void timeout(Duration value, Duration max, String name) {
        if (value.compareTo(Duration.ofMillis(100)) < 0 || value.compareTo(max) > 0) {
            throw invalid(name, "must be between 100ms and " + max.toSeconds() + "s");
        }
    }

    private static void range(long value, long min, long max, String name) {
        if (value < min || value > max) {
            throw invalid(name, "must be between " + min + " and " + max);
        }
    }

    private static IllegalStateException invalid(String name, String rule) {
        return new IllegalStateException("tripsync.ai." + name + " " + rule);
    }

    /** Never print the key. */
    @Override
    public String toString() {
        return "AiProperties[enabled=" + enabled + ", apiKey=" + (hasKey() ? "***" : "<unset>") + ", model=" + model
                + ", thinkingLevel=" + thinkingLevel + ", connectTimeout=" + connectTimeout + ", requestTimeout="
                + requestTimeout + ", maxRequestBytes=" + maxRequestBytes + ", maxResponseBytes=" + maxResponseBytes
                + ", maxOutputTokens=" + maxOutputTokens + ", perUserPerMinute=" + perUserPerMinute
                + ", perUserPerDay=" + perUserPerDay + ", globalPerMinute=" + globalPerMinute + ", globalPerDay="
                + globalPerDay + ", perUserConcurrent=" + perUserConcurrent + ", globalConcurrent=" + globalConcurrent
                + ", perUserTokensPerDay=" + perUserTokensPerDay + ", globalTokensPerDay=" + globalTokensPerDay + "]";
    }
}
