package com.tripsync.user;

import java.time.Clock;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Wires the username-operation throttle; invalid limits fail the application context at startup. */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(UsernameThrottleProperties.class)
class UsernameConfig {

    @Bean
    UsernameThrottle usernameThrottle(UsernameThrottleProperties props) {
        return new UsernameThrottle(props, Clock.systemUTC());
    }
}
