package com.tripsync.user;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Loads the reserved-username list once at start-up, so an invalid resource stops the application early. */
@Configuration(proxyBeanMethods = false)
class ReservedUsernamesConfig {

    @Bean
    ReservedUsernames reservedUsernames() {
        return ReservedUsernames.fromResource(ReservedUsernames.DEFAULT_RESOURCE);
    }
}
