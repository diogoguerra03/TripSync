package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.oauth2.jwt.Jwt;

class CurrentIdentityTest {

    private static Jwt jwt(String sub, String email) {
        Jwt.Builder builder = Jwt.withTokenValue("token-value-secret").header("alg", "ES256")
                .issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(60));
        if (sub != null) {
            builder.subject(sub);
        }
        if (email != null) {
            builder.claim("email", email);
        }
        return builder.claim("name", "Secret Name").build();
    }

    @Test
    void toStringRevealsNothing() {
        UUID id = UUID.randomUUID();
        CurrentIdentity identity = CurrentIdentity.from(jwt(id.toString(), "private@example.com"));

        assertThat(identity.toString()).isEqualTo("CurrentIdentity[REDACTED]");
        assertThat(identity.toString()).doesNotContain(id.toString(), "private@example.com", "Secret Name");
        assertThat("" + identity).isEqualTo("CurrentIdentity[REDACTED]");
    }

    @Test
    void email320IsAcceptedAnd321Rejected() {
        String domain = "@example.com";
        String ok = "a".repeat(320 - domain.length()) + domain;
        String tooLong = "a".repeat(321 - domain.length()) + domain;
        UUID id = UUID.randomUUID();

        assertThat(CurrentIdentity.from(jwt(id.toString(), ok)).email()).hasSize(320);
        assertThatThrownBy(() -> CurrentIdentity.from(jwt(id.toString(), tooLong)))
                .isInstanceOf(InvalidIdentityException.class);
    }

    @Test
    void invalidIdentityMessageNeverContainsClaimValues() {
        assertThatThrownBy(() -> CurrentIdentity.from(jwt("not-a-uuid", "private@example.com")))
                .isInstanceOf(InvalidIdentityException.class)
                .message().doesNotContain("not-a-uuid", "private@example.com");
        assertThatThrownBy(() -> CurrentIdentity.from(jwt(UUID.randomUUID().toString(), null)))
                .isInstanceOf(InvalidIdentityException.class);
        assertThatThrownBy(() -> CurrentIdentity.from(jwt(null, "a@example.com")))
                .isInstanceOf(InvalidIdentityException.class);
    }

    @Test
    void unicodeAndIdnEmailsAreAccepted() {
        UUID id = UUID.randomUUID();
        for (String email : new String[] {"josé@exemplo.pt", "李雷@例え.jp",
            "user@münchen.de", "user@xn--mnchen-3ya.de", "a😀@example.com"}) {
            assertThat(CurrentIdentity.from(jwt(id.toString(), email)).email()).isEqualTo(email);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "a\u0000b@example.com", "a\u0007b@example.com", "a\u007fb@example.com",
        "a\ud83d@example.com", "\udc00a@example.com",
        "a\u200bb@example.com", "a\u200cb@example.com", "a\u200db@example.com", "a\u202eb@example.com",
        "a\u2066b@example.com", "a\u200eb@example.com", "a\ufeffb@example.com", "a\u00adb@example.com",
        "a\u2060b@example.com", "a@example.com\u200b", "a\u2028b@example.com"})
    void unusableCodePointsInEmailAreRejectedGenerically(String email) {
        assertThatThrownBy(() -> CurrentIdentity.from(jwt(UUID.randomUUID().toString(), email)))
                .isInstanceOf(InvalidIdentityException.class)
                .message().doesNotContain("example.com");
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "josé@exemplo.pt", "jose\u0301@exemplo.pt", "李雷@例え.jp",
        "مريم@مثال.com",
        "ธนพ\u0e31ฒน\u0e4c@example.com", "a😀@example.com"})
    void ordinaryLettersMarksAndEmojiInEmailArePermitted(String email) {
        assertThat(CurrentIdentity.from(jwt(UUID.randomUUID().toString(), email)).email()).isEqualTo(email);
    }
}
