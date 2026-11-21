package com.tripsync.auth;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Import;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;

@TestConfiguration
@EnableMethodSecurity
@Import({SecurityConfig.class, ProbeController.class})
class SecurityTestConfig {
}
