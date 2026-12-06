package com.tripsync.routing;

import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
@EnableConfigurationProperties(RoutingProperties.class)
public class RoutingConfig {

    private static final Logger log = LoggerFactory.getLogger(RoutingConfig.class);

    @Bean
    RoutingProvider routingProvider(RoutingProperties properties,
            @Value("${tripsync.places.daily-budget:1300}") int searchDailyBudget,
            @Value("${tripsync.candidates.daily-budget:300}") int planningDailyBudget) {
        // The one place where the whole split of the key's daily credits is checked, whether or not anything is on.
        properties.validate(searchDailyBudget, planningDailyBudget);
        if (!properties.hasKey()) {
            log.warn("GEOAPIFY_API_KEY is not set: routing answers 503 until it is.");
            return new NotConfiguredRoutingProvider();
        }
        return new GeoapifyRoutingProvider(properties);
    }

    @Bean
    RoutingThrottle routingThrottle(RoutingProperties properties) {
        return new RoutingThrottle(properties, Clock.systemUTC());
    }

    @Bean
    RouteCache routeCache(RoutingProperties properties) {
        return new RouteCache(properties, Clock.systemUTC());
    }
}
