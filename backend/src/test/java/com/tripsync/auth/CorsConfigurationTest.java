package com.tripsync.auth;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.cors.CorsConfiguration;

class CorsConfigurationTest {

    private static CorsConfiguration configFor(String origins) {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/trips");
        request.setServletPath("/api/v1/trips");
        return new SecurityConfig().corsConfigurationSource(origins).getCorsConfiguration(request);
    }

    @Test
    void exposesOnlyRetryAfterAndKeepsOtherSettings() {
        CorsConfiguration config = configFor("http://localhost:8081");

        assertThat(config.getExposedHeaders()).containsExactly("Retry-After");
        assertThat(config.getAllowCredentials()).isFalse();
        assertThat(config.getAllowedHeaders()).containsExactly("Authorization", "Content-Type", "Accept");
        assertThat(config.getAllowedOrigins()).isEqualTo(List.of("http://localhost:8081"));
    }
}
