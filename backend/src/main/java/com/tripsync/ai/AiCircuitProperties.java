package com.tripsync.ai;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings of the {@link AiCircuitBreaker}. A threshold of 0 switches it off.
 */
@ConfigurationProperties("tripsync.ai.circuit")
public record AiCircuitProperties(Integer failureThreshold, Duration cooldown, Duration maxCooldown) {

    public AiCircuitProperties {
        failureThreshold = failureThreshold == null ? 3 : failureThreshold;
        cooldown = cooldown == null ? Duration.ofSeconds(30) : cooldown;
        maxCooldown = maxCooldown == null ? Duration.ofMinutes(5) : maxCooldown;
    }

    /** Startup validation. */
    void validate() {
        if (failureThreshold < 0 || failureThreshold > 100) {
            throw invalid("failure-threshold", "must be between 0 and 100");
        }
        if (cooldown.compareTo(Duration.ofSeconds(1)) < 0 || maxCooldown.compareTo(cooldown) < 0
                || maxCooldown.compareTo(Duration.ofHours(1)) > 0) {
            throw invalid("cooldown", "must be at least 1s and at most max-cooldown, which is at most 1h");
        }
    }

    private static IllegalStateException invalid(String name, String rule) {
        return new IllegalStateException("tripsync.ai.circuit." + name + " " + rule);
    }
}
