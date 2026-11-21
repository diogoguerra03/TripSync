package com.tripsync.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.nimbusds.jwt.JWTClaimsSet;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;

class JwtDecoderTest {

    @AfterAll
    static void stopJwks() {
        TestJwks.stop();
    }

    private final JwtDecoder decoder = SecurityConfig.buildDecoder(TestJwks.jwkSetUri(), TestJwks.props());

    private void assertRejected(String token) {
        assertThatThrownBy(() -> decoder.decode(token)).isInstanceOf(JwtException.class);
    }

    @Test
    void acceptsValidEs256Token() {
        Jwt jwt = decoder.decode(TestJwks.validToken());
        assertThat(jwt.getSubject()).isEqualTo("11111111-1111-1111-1111-111111111111");
    }

    @Test
    void acceptsTokenExpiredWithinClockSkew() {
        JWTClaimsSet c = TestJwks.claims(TestJwks.ISSUER, List.of("authenticated"), Instant.now().minusSeconds(30)).build();
        assertThat(decoder.decode(TestJwks.es256(TestJwks.SIGNING_KEY, c))).isNotNull();
    }

    @Test
    void rejectsTokenExpiredBeyondClockSkew() {
        JWTClaimsSet c = TestJwks.claims(TestJwks.ISSUER, List.of("authenticated"), Instant.now().minusSeconds(120)).build();
        assertRejected(TestJwks.es256(TestJwks.SIGNING_KEY, c));
    }

    private String tokenWithNbf(long offsetSeconds) {
        JWTClaimsSet c = TestJwks.claims(TestJwks.ISSUER, List.of("authenticated"), Instant.now().plusSeconds(3600))
                .notBeforeTime(java.util.Date.from(Instant.now().plusSeconds(offsetSeconds)))
                .build();
        return TestJwks.es256(TestJwks.SIGNING_KEY, c);
    }

    @Test
    void rejectsNbfBeyondClockSkew() {
        assertRejected(tokenWithNbf(120));
    }

    @Test
    void acceptsNbfWithinClockSkew() {
        assertThat(decoder.decode(tokenWithNbf(30))).isNotNull();
    }

    @Test
    void acceptsPastNbf() {
        assertThat(decoder.decode(tokenWithNbf(-300))).isNotNull();
    }

    @Test
    void rejectsTokenWithoutExp() {
        JWTClaimsSet c = new JWTClaimsSet.Builder()
                .subject("11111111-1111-1111-1111-111111111111")
                .issuer(TestJwks.ISSUER)
                .audience(List.of("authenticated"))
                .build();
        assertThat(c.getExpirationTime()).isNull();
        assertRejected(TestJwks.es256(TestJwks.SIGNING_KEY, c));
    }

    @Test
    void rejectsMissingIssuer() {
        JWTClaimsSet c = new JWTClaimsSet.Builder()
                .subject("11111111-1111-1111-1111-111111111111")
                .audience(List.of("authenticated"))
                .expirationTime(java.util.Date.from(Instant.now().plusSeconds(3600)))
                .build();
        assertRejected(TestJwks.es256(TestJwks.SIGNING_KEY, c));
    }

    @Test
    void rejectsWrongIssuer() {
        JWTClaimsSet c = TestJwks.claims("https://evil.example/auth/v1", List.of("authenticated"),
                Instant.now().plusSeconds(3600)).build();
        assertRejected(TestJwks.es256(TestJwks.SIGNING_KEY, c));
    }

    @Test
    void rejectsWrongAudience() {
        JWTClaimsSet c = TestJwks.claims(TestJwks.ISSUER, List.of("anon"), Instant.now().plusSeconds(3600)).build();
        assertRejected(TestJwks.es256(TestJwks.SIGNING_KEY, c));
    }

    @Test
    void rejectsMissingAudience() {
        JWTClaimsSet c = TestJwks.claims(TestJwks.ISSUER, null, Instant.now().plusSeconds(3600)).build();
        assertRejected(TestJwks.es256(TestJwks.SIGNING_KEY, c));
    }

    @Test
    void rejectsHs256Token() {
        assertRejected(TestJwks.hs256(TestJwks.validClaims().build()));
    }

    @Test
    void rejectsRs256Token() {
        assertRejected(TestJwks.rs256(TestJwks.validClaims().build()));
    }

    @Test
    void rejectsUnsignedAlgNoneToken() {
        assertRejected(TestJwks.unsigned(TestJwks.validClaims().build()));
    }

    @Test
    void rejectsTokenSignedByDifferentKey() {
        assertRejected(TestJwks.es256(TestJwks.OTHER_KEY, TestJwks.validClaims().build()));
    }

    @Test
    void rejectsGarbage() {
        assertRejected("not-a-jwt");
    }
}
