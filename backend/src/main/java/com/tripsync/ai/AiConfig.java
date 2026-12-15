package com.tripsync.ai;

import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Wires the AI foundation. The Gemini provider exists only when the feature is switched on AND a key is configured;
 * otherwise one that is not available, so the application starts and works without either.
 */
@Configuration
@EnableConfigurationProperties({AiProperties.class, AiCircuitProperties.class})
public class AiConfig {

    private static final Logger log = LoggerFactory.getLogger(AiConfig.class);

    @Bean
    AiProvider aiProvider(AiProperties properties) {
        properties.validate();
        if (!properties.enabled()) {
            return new NotConfiguredAiProvider();
        }
        if (!properties.hasKey()) {
            log.warn("AI is enabled but GOOGLE_GEMINI_API_KEY is not set: it stays unavailable.");
            return new NotConfiguredAiProvider();
        }
        log.info("AI is enabled with model {}. Its limits are per instance and are not a spending cap.",
                properties.model());
        return new GeminiAiProvider(properties);
    }

    @Bean
    AiService aiService(AiProvider provider, AiProperties properties, AiCircuitProperties circuit) {
        properties.validate();
        circuit.validate();
        return new AiService(provider, new AiBudget(properties, Clock.systemUTC()), properties, new AiCircuitBreaker(
                circuit.failureThreshold(), circuit.cooldown(), circuit.maxCooldown(), Clock.systemUTC()));
    }
}
