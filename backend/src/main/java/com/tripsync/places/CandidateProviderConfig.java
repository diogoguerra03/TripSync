package com.tripsync.places;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Wires candidate retrieval: the Geoapify provider only when the feature is switched on AND there is a key; otherwise
 * one that is not available, so the application starts and works without either. Nothing calls it from outside yet.
 */
@Configuration
@EnableConfigurationProperties(CandidateProperties.class)
public class CandidateProviderConfig {

    private static final Logger log = LoggerFactory.getLogger(CandidateProviderConfig.class);

    @Bean
    CandidateProvider candidateProvider(CandidateProperties properties) {
        properties.validate();
        if (!properties.enabled()) {
            return new NotConfiguredCandidateProvider();
        }
        if (!properties.hasKey()) {
            log.warn("Candidates are enabled but GEOAPIFY_API_KEY is not set: they stay unavailable.");
            return new NotConfiguredCandidateProvider();
        }
        log.info("Candidate retrieval is enabled. Its credit limits are per instance and are not a spending cap.");
        return new GeoapifyCandidateProvider(properties);
    }
}
