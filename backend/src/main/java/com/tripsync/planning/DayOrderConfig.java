package com.tripsync.planning;

import java.time.Clock;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Invalid limits fail the application context at startup. */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(DayOrderProperties.class)
class DayOrderConfig {

    @Bean
    DayOrderThrottle dayOrderThrottle(DayOrderProperties properties) {
        return new DayOrderThrottle(properties, Clock.systemUTC());
    }
}
