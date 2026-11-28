package com.tripsync.cover;

import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Wires the cover photographs: Unsplash when a key is configured, otherwise a provider that is simply not
 * available, so the application starts and works without a key.
 */
@Configuration
@EnableConfigurationProperties(UnsplashProperties.class)
public class CoverConfig {

    private static final Logger log = LoggerFactory.getLogger(CoverConfig.class);

    @Bean
    CoverThrottle coverThrottle(UnsplashProperties properties) {
        properties.validate();
        return new CoverThrottle(properties, Clock.systemUTC());
    }

    @Bean
    CoverProvider coverProvider(UnsplashProperties properties, CoverThrottle throttle) {
        properties.validate();
        if (!properties.hasKey()) {
            log.warn("UNSPLASH_ACCESS_KEY is not set: cover search and choice answer 503 until it is. "
                    + "Saved covers are still served.");
            return new NotConfiguredCoverProvider();
        }
        return new UnsplashCoverProvider(properties, throttle::providerRemaining);
    }
}
