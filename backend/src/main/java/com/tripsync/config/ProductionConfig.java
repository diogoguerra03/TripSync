package com.tripsync.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

/** Registers the startup guard of the {@code prod} profile. Static, so it runs before any other bean exists. */
@Configuration(proxyBeanMethods = false)
@Profile("prod")
class ProductionConfig {

    @Bean
    static ProductionConfigGuard productionConfigGuard() {
        return new ProductionConfigGuard();
    }
}
