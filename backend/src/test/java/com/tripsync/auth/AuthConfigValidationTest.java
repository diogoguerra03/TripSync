package com.tripsync.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.env.MockEnvironment;

class AuthConfigValidationTest {

    private static AuthProperties props(String url, boolean insecure) {
        return new AuthProperties(url, null, null, insecure);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", " ", "   \t"})
    void blankOrMissingUrlFails(String url) {
        assertThatThrownBy(() -> props(url, false).validate())
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("SUPABASE_URL");
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://p.supabase.co/", "https://p.supabase.co///", " https://p.supabase.co/ "})
    void trailingSlashesAreNormalized(String url) {
        AuthProperties p = props(url, false);
        assertThat(p.issuer()).isEqualTo("https://p.supabase.co/auth/v1");
        assertThat(p.jwkSetUri()).isEqualTo("https://p.supabase.co/auth/v1/.well-known/jwks.json");
    }

    @Test
    void httpsAccepted() {
        assertThatCode(() -> props("https://p.supabase.co", false).validate()).doesNotThrowAnyException();
    }

    @Test
    void httpRejectedByDefaultAndAcceptedOnlyWithOptIn() {
        assertThatThrownBy(() -> props("http://127.0.0.1:54321", false).validate())
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("allow-insecure-http");
        assertThatCode(() -> props("http://127.0.0.1:54321", true).validate()).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @ValueSource(strings = {"ftp://p.supabase.co", "p.supabase.co", "//p.supabase.co", "https://", "https:///path",
            "not a url"})
    void badSchemeOrHostRejectedEvenWithOptIn(String url) {
        assertThatThrownBy(() -> props(url, true).validate()).isInstanceOf(IllegalStateException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://user@p.supabase.co", "https://user:s3cret@p.supabase.co",
            "https://p.supabase.co?a=b", "https://p.supabase.co/?", "https://p.supabase.co?",
            "https://p.supabase.co#x", "https://p.supabase.co/#"})
    void userinfoQueryAndFragmentRejectedWithoutEchoingValue(String url) {
        assertThatThrownBy(() -> props(url, true).validate())
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("SUPABASE_URL")
                .hasMessageNotContaining("s3cret")
                .hasMessageNotContaining("p.supabase.co")
                .hasMessageNotContaining("a=b");
    }

    @Test
    void uppercaseSchemeIsLowercasedButHostAndPathCasePreserved() {
        AuthProperties p = props("HTTPS://Proj.Supabase.co/Base/", false);
        assertThat(p.supabaseUrl()).isEqualTo("https://Proj.Supabase.co/Base");
        assertThat(p.issuer()).isEqualTo("https://Proj.Supabase.co/Base/auth/v1");
        assertThat(p.jwkSetUri()).isEqualTo("https://Proj.Supabase.co/Base/auth/v1/.well-known/jwks.json");
        assertThatCode(p::validate).doesNotThrowAnyException();
    }

    @Test
    void uppercaseHttpStillNeedsOptIn() {
        assertThatThrownBy(() -> props("HTTP://127.0.0.1:54321", false).validate())
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("allow-insecure-http");
        assertThatCode(() -> props("HTTP://127.0.0.1:54321", true).validate()).doesNotThrowAnyException();
    }

    @Test
    void errorMessagesDoNotEchoTheValue() {
        assertThatThrownBy(() -> props("ftp://secret-host.example", false).validate())
                .hasMessageNotContaining("secret-host");
    }

    @Test
    void prodProfileRejectsInsecureOptIn() {
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("prod");
        assertThatThrownBy(() -> new SecurityConfig().jwtDecoder(props("http://127.0.0.1:1", true), env))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("prod");
        assertThatCode(() -> new SecurityConfig().jwtDecoder(props("https://p.supabase.co", false), env))
                .doesNotThrowAnyException();
    }

    @Test
    void corsOriginsAreTrimmedAndBlanksDropped() {
        assertThat(SecurityConfig.parseOrigins("a,,b")).containsExactly("a", "b");
        assertThat(SecurityConfig.parseOrigins("a, ,b")).containsExactly("a", "b");
        assertThat(SecurityConfig.parseOrigins(" a , b ,")).containsExactly("a", "b");
        assertThat(SecurityConfig.parseOrigins("")).isEmpty();
        assertThat(SecurityConfig.parseOrigins(" , ")).isEmpty();
        assertThat(SecurityConfig.parseOrigins(null)).isEmpty();
    }
}
