package com.tripsync.auth;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.nimbusds.jwt.JWTClaimsSet;
import com.tripsync.health.HealthController;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.MockMvc;

/** Real decoder (pointed at an in-process JWKS) wired through the actual filter chain. */
// The real SecurityConfig is imported, so it needs a Supabase URL to derive its issuer from. It is stated here (a placeholder that
// is never contacted: the decoder under test is pointed at the in-process JWKS), not taken from the environment or from the
// repo-root .env that application.yml imports on a developer machine.
@WebMvcTest(value = {HealthController.class, ProbeController.class},
        properties = "tripsync.auth.supabase-url=" + TestJwks.SUPABASE_URL)
@Import({SecurityTestConfig.class, BearerFilterChainTest.RealDecoderConfig.class})
class BearerFilterChainTest {

    @TestConfiguration
    static class RealDecoderConfig {
        @Bean
        @Primary
        JwtDecoder localJwksDecoder() {
            return SecurityConfig.buildDecoder(TestJwks.jwkSetUri(), TestJwks.props());
        }
    }

    @AfterAll
    static void stopJwks() {
        TestJwks.stop();
    }

    @Autowired
    private MockMvc mockMvc;

    private static String bearer(String token) {
        return "Bearer " + token;
    }

    @Test
    void validTokenIs200() throws Exception {
        mockMvc.perform(get("/api/v1/_test/protected").header("Authorization", bearer(TestJwks.validToken())))
                .andExpect(status().isOk());
    }

    @Test
    void expiredTokenIs401() throws Exception {
        JWTClaimsSet c = TestJwks.claims(TestJwks.ISSUER, List.of("authenticated"), Instant.now().minusSeconds(300)).build();
        assertInvalid(TestJwks.es256(TestJwks.SIGNING_KEY, c));
    }

    @Test
    void wrongIssuerIs401() throws Exception {
        JWTClaimsSet c = TestJwks.claims("https://evil.example/auth/v1", List.of("authenticated"),
                Instant.now().plusSeconds(3600)).build();
        assertInvalid(TestJwks.es256(TestJwks.SIGNING_KEY, c));
    }

    @Test
    void wrongAudienceIs401() throws Exception {
        JWTClaimsSet c = TestJwks.claims(TestJwks.ISSUER, List.of("anon"), Instant.now().plusSeconds(3600)).build();
        assertInvalid(TestJwks.es256(TestJwks.SIGNING_KEY, c));
    }

    @Test
    void hs256TokenIs401() throws Exception {
        assertInvalid(TestJwks.hs256(TestJwks.validClaims().build()));
    }

    private void assertInvalid(String token) throws Exception {
        mockMvc.perform(get("/api/v1/_test/protected").header("Authorization", bearer(token)))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("WWW-Authenticate", "Bearer error=\"invalid_token\""))
                .andExpect(header().string("Content-Type", MediaType.APPLICATION_PROBLEM_JSON_VALUE))
                .andExpect(jsonPath("$.status").value(401));
    }
}
