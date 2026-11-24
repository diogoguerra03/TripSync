package com.tripsync.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.env.MockEnvironment;

@ExtendWith(OutputCaptureExtension.class)
class EmailVerificationConfigTest {

    private static final String PUBLISHABLE = "sb_publishable_abcdef0123456789";

    private static String jwt(String payloadJson, boolean padded) {
        Base64.Encoder enc = padded ? Base64.getUrlEncoder() : Base64.getUrlEncoder().withoutPadding();
        return enc.encodeToString("{\"alg\":\"HS256\"}".getBytes(StandardCharsets.UTF_8)) + "."
                + enc.encodeToString(payloadJson.getBytes(StandardCharsets.UTF_8)) + ".c2lnbmF0dXJl";
    }

    private static EmailVerificationProperties props(String key) {
        return new EmailVerificationProperties(key, null, null, null);
    }

    private static MockEnvironment env(boolean prod) {
        MockEnvironment env = new MockEnvironment();
        if (prod) {
            env.setActiveProfiles("prod");
        }
        return env;
    }

    private static EmailVerification build(String url, boolean insecure, EmailVerificationProperties p, boolean prod) {
        return new EmailVerificationConfig().unthrottledVerification(
                new AuthProperties(url, null, null, insecure), p, env(prod));
    }

    // ---- defaults and binding ------------------------------------------------------------------------

    @Test
    void defaultsAreTwoSecondConnectThreeSecondReadAnd64Kb() {
        EmailVerificationProperties p = props(null);

        assertThat(p.connectTimeout()).isEqualTo(Duration.ofSeconds(2));
        assertThat(p.readTimeout()).isEqualTo(Duration.ofSeconds(3));
        assertThat(p.maxResponseBytes()).isEqualTo(65536);
        assertThat(p.publishableKey()).isEmpty();
    }

    @Test
    void bindsFromConfigurationProperties() {
        Binder binder = new Binder(new MapConfigurationPropertySource(Map.of(
                "tripsync.auth.email-verification.publishable-key", " " + PUBLISHABLE + " ",
                "tripsync.auth.email-verification.connect-timeout", "500ms",
                "tripsync.auth.email-verification.read-timeout", "1s",
                "tripsync.auth.email-verification.max-response-bytes", "2048")));

        EmailVerificationProperties p = binder.bind("tripsync.auth.email-verification",
                EmailVerificationProperties.class).get();

        assertThat(p.publishableKey()).isEqualTo(PUBLISHABLE);
        assertThat(p.connectTimeout()).isEqualTo(Duration.ofMillis(500));
        assertThat(p.readTimeout()).isEqualTo(Duration.ofSeconds(1));
        assertThat(p.maxResponseBytes()).isEqualTo(2048);
    }

    @Test
    void toStringNeverContainsTheKey() {
        assertThat(props(PUBLISHABLE).toString()).doesNotContain(PUBLISHABLE).doesNotContain("abcdef");
    }

    // ---- key validation -----------------------------------------------------------------------------

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "   "})
    void blankKeyIsRefusedInProdAndAllowedElsewhere(String key) {
        assertThatThrownBy(() -> props(key).validate(true))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("SUPABASE_PUBLISHABLE_KEY");
        assertThatCode(() -> props(key).validate(false)).doesNotThrowAnyException();
    }

    private static void assertRejected(String key, String messagePart) {
        for (boolean prod : new boolean[] {true, false}) {
            assertThatThrownBy(() -> props(key).validate(prod))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining(messagePart)
                    .hasMessageNotContaining(key).hasMessageNotContaining("c2lnbmF0dXJl")
                    .hasMessageNotContaining("eyJ");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"sb_secret_abcdef0123456789", "SB_SECRET_abcdef0123456789", "Sb_Secret_abcdef0123456789"})
    void secretKeysAreRefusedInEveryProfileWithoutEchoing(String key) {
        assertRejected(key, "secret/service_role");
        for (boolean prod : new boolean[] {true, false}) {
            assertThatThrownBy(() -> props(key).validate(prod)).hasMessageNotContaining("abcdef");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"service_role", "SERVICE_ROLE", "Service_Role", " service_role "})
    void serviceRoleJwtsAreRefusedPaddedOrNotAndAnyCase(String role) {
        for (boolean padded : new boolean[] {true, false}) {
            assertRejected(jwt("{\"iss\":\"supabase\",\"role\":\"" + role + "\"}", padded), "secret/service_role");
        }
    }

    @Test
    void userAccessTokensMistakenlyConfiguredAsTheKeyAreRefused() {
        assertRejected(jwt("{\"role\":\"authenticated\",\"sub\":\"11111111-1111-1111-1111-111111111111\","
                + "\"session_id\":\"22222222-2222-2222-2222-222222222222\"}", false), "user access token");
        assertRejected(jwt("{\"role\":\"AUTHENTICATED\"}", true), "user access token");
        assertRejected(jwt("{\"role\":\"anon\",\"sub\":\"x\"}", false), "user access token");
        assertRejected(jwt("{\"session_id\":\"x\"}", false), "user access token");
    }

    @Test
    void legacyAnonJwtsAreNotSupportedAndOtherJwtShapesAreRefused() {
        assertRejected(jwt("{\"iss\":\"supabase\",\"role\":\"anon\"}", false), "legacy JWT");
        assertRejected(jwt("{\"iss\":\"supabase\",\"role\":\"anon\"}", true), "legacy JWT");
        assertRejected(jwt("{\"role\":42}", false), "legacy JWT");
        assertRejected("eyJhbGciOiJIUzI1NiJ9", "legacy JWT");
        assertRejected("a.b.c", "legacy JWT");
        assertRejected("aaa.!!!.ccc", "legacy JWT");
        assertRejected("x.e30.y", "legacy JWT");
    }

    @ParameterizedTest
    @ValueSource(strings = {"<your-publishable-key>", "your_supabase_key", "changeme",
            "sb_publishable_<paste-here-1234>", "sb_publishable_...", "sb_publishable...",
            "sb_publishable_xxx", "sb_publishable_xxxxxxxxxxxxxxxxxxxx", "sb_publishable_aaaaaaaaaaaaaaaaaaaa",
            "sb_publishable_11111111111111111", "sb_publishable_changeme_changeme_123",
            "sb_publishable_PLACEHOLDER_value_123", "sb_publishable_Example_key_0123456789",
            "sb_publishable_YOUR_KEY_HERE_0123456", "sb_publishable_your_key_here_replace_me",
            "sb_publishable_AbcdXXXXefghijklmnop"})
    void placeholdersAreRefusedWithoutEchoing(String key) {
        for (boolean prod : new boolean[] {true, false}) {
            assertThatThrownBy(() -> props(key).validate(prod))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageNotContaining(key);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"sb_publishable_short", "sb_publishable_abcdefghijklmno",
            "SB_PUBLISHABLE_abcdef0123456789", "pk_live_abcdef0123456789abcdef", "abcdef0123456789abcdef",
            "sb_publishable_abcdef0123456789!", "sb_publishable_abcdef.0123456789",
            "sb_publishable_abcdef/0123456789"})
    void malformedPublishableKeysAreRefused(String key) {
        assertThatThrownBy(() -> props(key).validate(false)).isInstanceOf(IllegalStateException.class)
                .hasMessageNotContaining(key);
    }

    @ParameterizedTest
    @ValueSource(strings = {"sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH", "sb_publishable_abcdef0123456789",
            "sb_publishable_unit-test-key-0123456789", "sb_publishable_AbxxxCdEfGhIjKlMnOpQrS",
            "sb_publishable_a-b_c-d_e-f_g-h_"})
    void wellFormedPublishableKeysAreAccepted(String key) {
        assertThatCode(() -> props(key).validate(true)).doesNotThrowAnyException();
    }

    @Test
    void publishableKeyLengthBoundaries() {
        assertThatCode(() -> props("sb_publishable_" + "aB3-".repeat(4)).validate(true)).doesNotThrowAnyException();
        assertThatThrownBy(() -> props("sb_publishable_" + "aB3-".repeat(3) + "aB3").validate(true))
                .isInstanceOf(IllegalStateException.class);
        assertThatCode(() -> props("sb_publishable_" + "aB3-".repeat(32)).validate(true)).doesNotThrowAnyException();
        assertThatThrownBy(() -> props("sb_publishable_" + "aB3-".repeat(32) + "a").validate(true))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void theEnvExamplePlaceholderIsRejectedAsAPlaceholder() throws Exception {
        Path file = Stream.of(Path.of("..", ".env.example"), Path.of(".env.example"),
                        Path.of("..", "..", ".env.example"))
                .filter(Files::isRegularFile).findFirst()
                .orElseThrow(() -> new AssertionError(".env.example not found"));
        String line = Files.readAllLines(file).stream().filter(l -> l.startsWith("SUPABASE_PUBLISHABLE_KEY="))
                .findFirst().orElseThrow(() -> new AssertionError("SUPABASE_PUBLISHABLE_KEY missing in .env.example"));
        String example = line.substring("SUPABASE_PUBLISHABLE_KEY=".length()).strip();

        assertThat(example).startsWith("sb_publishable_"); // right format, so only the placeholder rule can reject it
        for (boolean prod : new boolean[] {true, false}) {
            assertThatThrownBy(() -> props(example).validate(prod)).isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("placeholder");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"key with space", "key\twith\ttab", "kéy", "key\nnewline"})
    void malformedKeysAreRefusedWithoutEchoing(String key) {
        assertThatThrownBy(() -> props(key).validate(false))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageNotContaining("with").hasMessageNotContaining("newline");
    }

    @Test
    void overlongKeyIsRefused() {
        assertThatThrownBy(() -> props("k".repeat(1025)).validate(false)).isInstanceOf(IllegalStateException.class);
    }

    // ---- bounds -------------------------------------------------------------------------------------

    @ParameterizedTest
    @ValueSource(strings = {"PT0S", "PT0.05S", "PT11S", "PT-1S"})
    void timeoutsOutsideTheBoundsAreRefused(String duration) {
        Duration bad = Duration.parse(duration);

        assertThatThrownBy(() -> new EmailVerificationProperties(PUBLISHABLE, bad, null, null).validate(false))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("connect-timeout")
                .hasMessageNotContaining(PUBLISHABLE);
        assertThatThrownBy(() -> new EmailVerificationProperties(PUBLISHABLE, null, bad, null).validate(false))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("read-timeout");
    }

    @ParameterizedTest
    @ValueSource(ints = {0, -1, 1023, 1_048_577})
    void maxResponseBytesOutsideTheBoundsIsRefused(int bytes) {
        assertThatThrownBy(() -> new EmailVerificationProperties(PUBLISHABLE, null, null, bytes).validate(false))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("max-response-bytes");
    }

    @Test
    void boundaryValuesAreAccepted() {
        assertThatCode(() -> new EmailVerificationProperties(PUBLISHABLE, Duration.ofMillis(100),
                Duration.ofSeconds(10), 1024).validate(true)).doesNotThrowAnyException();
        assertThatCode(() -> new EmailVerificationProperties(PUBLISHABLE, Duration.ofSeconds(10),
                Duration.ofMillis(100), 1_048_576).validate(true)).doesNotThrowAnyException();
    }

    // ---- wiring -------------------------------------------------------------------------------------

    @Test
    void prodWithoutKeyFailsStartup() {
        assertThatThrownBy(() -> build("https://p.supabase.co", false, props(""), true))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("SUPABASE_PUBLISHABLE_KEY");
    }

    @Test
    void devWithoutKeyStartsAndFailsClosed() {
        EmailVerification v = build("https://p.supabase.co", false, props(""), false);

        assertThat(v).isInstanceOf(NotConfiguredEmailVerification.class);
        assertThatThrownBy(() -> v.verify("tok", UUID.randomUUID()))
                .isInstanceOfSatisfying(EmailVerificationException.class, e -> {
                    assertThat(e.reason()).isEqualTo(EmailVerificationException.Reason.UNAVAILABLE);
                    assertThat(e.category()).isEqualTo(EmailVerificationException.Category.NOT_CONFIGURED);
                });
    }

    @Test
    void devWithoutKeyWarnsOnceAtStartupWithoutSecrets(CapturedOutput output) {
        build("https://p.supabase.co", false, props(""), false);

        String log = output.getAll();
        assertThat(log).contains("SUPABASE_PUBLISHABLE_KEY is not set").contains("503");
        assertThat(log.split("SUPABASE_PUBLISHABLE_KEY is not set", -1)).hasSize(2); // exactly once
    }

    @Test
    void configuredKeyAndProdLogNoNotConfiguredWarning(CapturedOutput output) {
        build("https://p.supabase.co", false, props(PUBLISHABLE), false);
        build("https://p.supabase.co", false, props(PUBLISHABLE), true);

        assertThat(output.getAll()).doesNotContain("is not set").doesNotContain(PUBLISHABLE);
    }

    @Test
    void prodWithoutKeyFailsInsteadOfWarning(CapturedOutput output) {
        assertThatThrownBy(() -> build("https://p.supabase.co", false, props(""), true))
                .isInstanceOf(IllegalStateException.class);

        assertThat(output.getAll()).doesNotContain("NOT configured");
    }

    @Test
    void prodWithHttpsAndKeyBuildsTheRealVerifier() {
        EmailVerification v = build("https://p.supabase.co/", false, props(PUBLISHABLE), true);

        assertThat(v).isInstanceOf(SupabaseEmailVerification.class);
        assertThat(((SupabaseEmailVerification) v).endpoint().toString())
                .isEqualTo("https://p.supabase.co/auth/v1/user");
    }

    @Test
    void httpBaseUrlNeedsTheInsecureFlagAndIsNeverAllowedInProd() {
        assertThatThrownBy(() -> build("http://127.0.0.1:54321", false, props(PUBLISHABLE), true))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("https");
        assertThatThrownBy(() -> build("http://127.0.0.1:54321", true, props(PUBLISHABLE), true))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("prod");
        assertThatThrownBy(() -> build("http://127.0.0.1:54321", false, props(PUBLISHABLE), false))
                .isInstanceOf(IllegalStateException.class);
        assertThatCode(() -> build("http://127.0.0.1:54321", true, props(PUBLISHABLE), false))
                .doesNotThrowAnyException();
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://user:s3cret@p.supabase.co", "https://p.supabase.co?a=b",
            "https://p.supabase.co#frag", "https://", "ftp://p.supabase.co", ""})
    void unsafeBaseUrlsAreRefusedWithoutEchoing(String url) {
        assertThatThrownBy(() -> build(url, true, props(PUBLISHABLE), false))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageNotContaining("s3cret").hasMessageNotContaining("a=b")
                .hasMessageNotContaining(PUBLISHABLE);
    }

    @Test
    void secretKeyFailsWiringWithoutEchoing() {
        assertThatThrownBy(() -> build("https://p.supabase.co", false, props("sb_secret_zzz999"), false))
                .isInstanceOf(IllegalStateException.class).hasMessageNotContaining("zzz999");
    }
}
