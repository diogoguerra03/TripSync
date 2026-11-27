package com.tripsync.places;

import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Wires the place search: the Geoapify provider when a key is configured, otherwise one that is simply not
 * available, so the application starts and works without a key.
 */
@Configuration
@EnableConfigurationProperties(PlaceSearchProperties.class)
public class PlaceSearchConfig {

    private static final Logger log = LoggerFactory.getLogger(PlaceSearchConfig.class);

    @Bean
    PlaceProvider placeProvider(PlaceSearchProperties properties) {
        properties.validate();
        if (!properties.hasKey()) {
            log.warn("GEOAPIFY_API_KEY is not set: place search answers 503 until it is. Manual locations work.");
            return new NotConfiguredPlaceProvider();
        }
        return new GeoapifyPlaceProvider(properties);
    }

    @Bean
    PlaceSearchThrottle placeSearchThrottle(PlaceSearchProperties properties) {
        return new PlaceSearchThrottle(properties, Clock.systemUTC());
    }
}
