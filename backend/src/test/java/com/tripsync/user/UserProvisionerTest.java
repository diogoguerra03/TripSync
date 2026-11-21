package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.oauth2.jwt.Jwt;

class UserProvisionerTest {

    private static final UUID ID = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final String EMAIL = "me@example.com";
    private static final Instant T0 = Instant.parse("2026-01-01T00:00:00Z");

    private UserRepository repo;
    private UserProvisioner provisioner;

    @BeforeEach
    void setUp() {
        repo = mock(UserRepository.class);
        provisioner = new UserProvisioner(new UserService(repo));
    }

    private static Jwt jwt(String subject, String email) {
        Jwt.Builder builder = Jwt.withTokenValue("t").header("alg", "none").issuedAt(T0).expiresAt(T0.plusSeconds(60));
        if (subject != null) {
            builder.subject(subject);
        }
        if (email != null) {
            builder.claim("email", email);
        }
        return builder.build();
    }

    @Test
    void provisionsTheUserFromAValidToken() {
        User stored = TestUsers.user(ID, EMAIL, "me", T0, T0);
        when(repo.findById(ID)).thenReturn(Optional.empty(), Optional.of(stored));
        when(repo.insertIfAbsent(any(), anyString(), anyString())).thenReturn(1);

        provisioner.ensureProvisioned(jwt(ID.toString(), EMAIL));

        verify(repo).insertIfAbsent(eq(ID), eq(EMAIL), eq("me"));
    }

    @Test
    void isIdempotentForTheSameUser() {
        User stored = TestUsers.user(ID, EMAIL, "me", T0, T0);
        when(repo.findById(ID)).thenReturn(Optional.empty(), Optional.of(stored), Optional.of(stored));
        when(repo.insertIfAbsent(any(), anyString(), anyString())).thenReturn(1);

        provisioner.ensureProvisioned(jwt(ID.toString(), EMAIL));
        provisioner.ensureProvisioned(jwt(ID.toString(), EMAIL));

        verify(repo, times(1)).insertIfAbsent(any(), anyString(), anyString());
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  ", "not-a-uuid"})
    void aTokenWithoutAUuidSubjectIsRejectedAsAnAuthenticationFailureAndProvisionsNothing(String subject) {
        assertThatThrownBy(() -> provisioner.ensureProvisioned(jwt(subject, EMAIL)))
                .isInstanceOf(InvalidIdentityException.class)
                .isInstanceOf(AuthenticationException.class);
        verifyNoInteractions(repo);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "   ", "a\u0000b@example.com", "a​b@example.com"})
    void aTokenWithoutAUsableEmailIsRejectedAsAnAuthenticationFailureAndProvisionsNothing(String email) {
        assertThatThrownBy(() -> provisioner.ensureProvisioned(jwt(ID.toString(), email)))
                .isInstanceOf(InvalidIdentityException.class)
                .isInstanceOf(AuthenticationException.class);
        verifyNoInteractions(repo);
    }

    @Test
    void anOverlongEmailIsRejectedAndProvisionsNothing() {
        assertThatThrownBy(() -> provisioner.ensureProvisioned(jwt(ID.toString(), "a".repeat(321))))
                .isInstanceOf(InvalidIdentityException.class);
        verifyNoInteractions(repo);
    }
}
