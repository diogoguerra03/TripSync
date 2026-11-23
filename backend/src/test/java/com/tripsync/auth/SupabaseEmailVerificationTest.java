package com.tripsync.auth;

import static com.tripsync.auth.EmailVerificationException.Reason.BAD_RESPONSE;
import static com.tripsync.auth.EmailVerificationException.Reason.NOT_VERIFIED;
import static com.tripsync.auth.EmailVerificationException.Reason.UNAUTHENTICATED;
import static com.tripsync.auth.EmailVerificationException.Reason.UNAVAILABLE;
import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Function;
import java.util.function.Consumer;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import tools.jackson.databind.json.JsonMapper;

/** Talks to an in-process fake Supabase (no network). */
@ExtendWith(OutputCaptureExtension.class)
class SupabaseEmailVerificationTest {

    private static final UUID USER = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final String TOKEN = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.c2lnbmF0dXJlLXNlY3JldC10b2tlbg";
    private static final String KEY = "sb_publishable_unit-test-key-0123456789";
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String JSON_TYPE = "application/json";

    private FakeSupabaseServer server;

    @BeforeEach
    void start() {
        server = new FakeSupabaseServer();
    }

    @AfterEach
    void stop() {
        server.close();
    }

    // ---- helpers -------------------------------------------------------------------------------------

    private static SupabaseEmailVerification verifier(String baseUrl, Duration read, int maxBytes) {
        return new SupabaseEmailVerification(new AuthProperties(baseUrl, null, null, true),
                new EmailVerificationProperties(KEY, Duration.ofSeconds(1), read, maxBytes));
    }

    private SupabaseEmailVerification verifier() {
        return verifier(server.baseUrl(), Duration.ofSeconds(2), 65536);
    }

    private static Map<String, Object> okUser() {
        Map<String, Object> user = new LinkedHashMap<>();
        user.put("id", USER.toString());
        user.put("aud", "authenticated");
        user.put("role", "authenticated");
        user.put("email", "Alice@Example.COM");
        user.put("email_confirmed_at", "2026-01-01T10:00:00.123456Z");
        user.put("confirmed_at", "2026-01-01T10:00:00.123456Z");
        user.put("phone", "");
        user.put("is_anonymous", false);
        user.put("user_metadata", Map.of("email_verified", false));
        user.put("app_metadata", Map.of("provider", "email"));
        user.put("identities", List.of());
        user.put("some_future_field", Map.of("x", 1)); // unknown fields must be tolerated
        return user;
    }

    private static String json(Map<String, Object> value) {
        return JSON.writeValueAsString(value);
    }

    private VerifiedEmail verifyUser(Consumer<Map<String, Object>> mutation) {
        Map<String, Object> user = okUser();
        mutation.accept(user);
        server.respond(200, JSON_TYPE, json(user));
        return verifier().verify(TOKEN, USER);
    }

    private static EmailVerificationException.Reason reasonOf(Runnable call) {
        try {
            call.run();
        } catch (EmailVerificationException e) {
            return e.reason();
        }
        throw new AssertionError("expected an EmailVerificationException");
    }

    private EmailVerificationException.Reason verifyReason() {
        return reasonOf(() -> verifier().verify(TOKEN, USER));
    }

    // ---- happy path ----------------------------------------------------------------------------------

    @Test
    void verifiedEmailIsTheNormalizedOneReturnedBySupabase() {
        VerifiedEmail result = verifyUser(u -> { });

        assertThat(result.userId()).isEqualTo(USER);
        assertThat(result.email()).isEqualTo("alice@example.com");
        assertThat(result.toString()).doesNotContain("alice").doesNotContain(USER.toString());
    }

    @Test
    void emailIsStrippedNfcNormalizedAndLowerCased() {
        VerifiedEmail result = verifyUser(u -> u.put("email", "  José@EXAMPLE.com "));

        assertThat(result.email()).isEqualTo("josé@example.com");
    }

    @Test
    void identityFieldsInMetadataNeverReplaceTheReturnedEmail() {
        VerifiedEmail result = verifyUser(u -> {
            u.put("user_metadata", Map.of("email", "mallory@evil.test", "email_verified", true));
            u.put("app_metadata", Map.of("email", "mallory@evil.test"));
            u.put("new_email", "pending@example.com"); // pending change: the current confirmed one is returned
        });

        assertThat(result.email()).isEqualTo("alice@example.com");
    }

    @ParameterizedTest
    @ValueSource(strings = {"application/json", "application/json; charset=utf-8", "APPLICATION/JSON"})
    void jsonContentTypeVariantsAreAccepted(String contentType) {
        server.respond(200, contentType, json(okUser()));

        assertThat(verifier().verify(TOKEN, USER).email()).isEqualTo("alice@example.com");
    }

    @Test
    void expiredBanAndNullBanDoNotBlockVerification() {
        assertThat(verifyUser(u -> u.put("banned_until", Instant.now().minusSeconds(3600).toString())).email())
                .isEqualTo("alice@example.com");
        assertThat(verifyUser(u -> u.put("banned_until", null)).email()).isEqualTo("alice@example.com");
        assertThat(verifyUser(u -> u.put("deleted_at", null)).email()).isEqualTo("alice@example.com");
    }

    // ---- decision rules on a 200 response -----------------------------------------------------------

    record Case(String name, Consumer<Map<String, Object>> mutation, EmailVerificationException.Reason expected) {
        @Override
        public String toString() {
            return name + " -> " + expected;
        }
    }

    private static Case c(String name, Consumer<Map<String, Object>> mutation,
            EmailVerificationException.Reason expected) {
        return new Case(name, mutation, expected);
    }

    static Stream<Case> userRules() {
        return Stream.of(
                // confirmation evidence
                c("no email_confirmed_at", u -> u.remove("email_confirmed_at"), NOT_VERIFIED),
                c("null email_confirmed_at", u -> u.put("email_confirmed_at", null), NOT_VERIFIED),
                c("empty email_confirmed_at", u -> u.put("email_confirmed_at", ""), NOT_VERIFIED),
                c("malformed email_confirmed_at", u -> u.put("email_confirmed_at", "yesterday"), NOT_VERIFIED),
                c("numeric email_confirmed_at", u -> u.put("email_confirmed_at", 1735689600), NOT_VERIFIED),
                c("only phone confirmed: confirmed_at set by phone, no email_confirmed_at", u -> {
                    u.remove("email_confirmed_at");
                    u.put("phone", "+15555550100");
                    u.put("phone_confirmed_at", "2026-01-01T10:00:00Z");
                    u.put("confirmed_at", "2026-01-01T10:00:00Z");
                }, NOT_VERIFIED),
                c("email_confirmed_at in the future", u -> u.put("email_confirmed_at",
                        Instant.now().plus(Duration.ofHours(1)).toString()), NOT_VERIFIED),
                c("email_confirmed_at far in the future", u -> u.put("email_confirmed_at", "2999-01-01T00:00:00Z"),
                        NOT_VERIFIED),
                c("email_confirmed_at huge year", u -> u.put("email_confirmed_at", "+999999999-12-31T23:59:59Z"),
                        NOT_VERIFIED),
                c("email_confirmed_at before 2000", u -> u.put("email_confirmed_at", "1999-12-31T23:59:59Z"),
                        NOT_VERIFIED),
                c("email_confirmed_at epoch", u -> u.put("email_confirmed_at", "1970-01-01T00:00:00Z"), NOT_VERIFIED),
                c("email_confirmed_at zero value", u -> u.put("email_confirmed_at", "0001-01-01T00:00:00Z"),
                        NOT_VERIFIED),
                c("user_metadata.email_verified without confirmation", u -> {
                    u.remove("email_confirmed_at");
                    u.remove("confirmed_at");
                    u.put("user_metadata", Map.of("email_verified", true));
                }, NOT_VERIFIED),
                c("app_metadata claims are ignored", u -> {
                    u.remove("email_confirmed_at");
                    u.put("app_metadata", Map.of("email_verified", true, "email_confirmed_at", "2026-01-01T00:00:00Z"));
                }, NOT_VERIFIED),
                // email
                c("missing email", u -> u.remove("email"), NOT_VERIFIED),
                c("null email", u -> u.put("email", null), NOT_VERIFIED),
                c("empty email", u -> u.put("email", ""), NOT_VERIFIED),
                c("blank email", u -> u.put("email", "   "), NOT_VERIFIED),
                c("email without @", u -> u.put("email", "plainstring"), NOT_VERIFIED),
                c("email with two @", u -> u.put("email", "a@b@c.com"), NOT_VERIFIED),
                c("email with space inside", u -> u.put("email", "a b@c.com"), NOT_VERIFIED),
                c("email with NUL", u -> u.put("email", "a\u0000@b.com"), NOT_VERIFIED),
                c("email with newline", u -> u.put("email", "a\n@b.com"), NOT_VERIFIED),
                c("email with zero-width space", u -> u.put("email", "a​@b.com"), NOT_VERIFIED),
                c("email with bidi override", u -> u.put("email", "a‮@b.com"), NOT_VERIFIED),
                c("email with line separator", u -> u.put("email", "a @b.com"), NOT_VERIFIED),
                c("oversized email", u -> u.put("email", "a".repeat(310) + "@example.com"), NOT_VERIFIED),
                c("non-string email", u -> u.put("email", 123), BAD_RESPONSE),
                c("object email", u -> u.put("email", Map.of("a", "b")), BAD_RESPONSE),
                // user identity
                c("user id mismatch", u -> u.put("id", "22222222-2222-2222-2222-222222222222"), BAD_RESPONSE),
                c("missing id", u -> u.remove("id"), BAD_RESPONSE),
                c("null id", u -> u.put("id", null), BAD_RESPONSE),
                c("numeric id", u -> u.put("id", 1), BAD_RESPONSE),
                c("lenient non-canonical uuid", u -> u.put("id", "1-1-1-1-1"), BAD_RESPONSE),
                c("not a uuid", u -> u.put("id", "alice"), BAD_RESPONSE),
                // account state
                c("anonymous", u -> u.put("is_anonymous", true), NOT_VERIFIED),
                c("missing is_anonymous", u -> u.remove("is_anonymous"), BAD_RESPONSE),
                c("string is_anonymous", u -> u.put("is_anonymous", "false"), BAD_RESPONSE),
                c("banned in the future", u -> u.put("banned_until", Instant.now().plusSeconds(3600).toString()),
                        NOT_VERIFIED),
                c("banned until far future", u -> u.put("banned_until", "2999-01-01T00:00:00Z"), NOT_VERIFIED),
                c("malformed banned_until", u -> u.put("banned_until", "soon"), NOT_VERIFIED),
                c("numeric banned_until", u -> u.put("banned_until", 4102444800L), NOT_VERIFIED),
                c("empty banned_until", u -> u.put("banned_until", ""), NOT_VERIFIED),
                c("deleted", u -> u.put("deleted_at", "2026-01-02T00:00:00Z"), NOT_VERIFIED),
                c("malformed deleted_at", u -> u.put("deleted_at", "x"), NOT_VERIFIED));
    }

    @ParameterizedTest
    @MethodSource("userRules")
    void userRulesFailClosed(Case testCase) {
        assertThat(reasonOf(() -> verifyUser(testCase.mutation()))).isEqualTo(testCase.expected());
    }

    // ---- HTTP status handling -----------------------------------------------------------------------

    private EmailVerificationException verifyFailure() {
        try {
            verifier().verify(TOKEN, USER);
        } catch (EmailVerificationException e) {
            return e;
        }
        throw new AssertionError("expected an EmailVerificationException");
    }

    @ParameterizedTest
    @ValueSource(strings = {"bad_jwt", "session_not_found", "session_expired", "user_not_found"})
    void goTrueSessionErrorCodesOn403AreUnauthenticated(String code) {
        server.respond(403, JSON_TYPE, "{\"code\":403,\"error_code\":\"" + code + "\",\"msg\":\"x\"}");

        EmailVerificationException e = verifyFailure();

        assertThat(e.reason()).isEqualTo(UNAUTHENTICATED);
        assertThat(e.category()).isEqualTo(EmailVerificationException.Category.SESSION_INVALID);
    }

    /** Could be OUR bad/rotated key or the gateway: must never make the client drop the user's session. */
    @ParameterizedTest
    @CsvSource(delimiter = '|', nullValues = "NULL", value = {
            "401|application/json|{\"message\":\"Invalid API key\"}",
            "401|application/json|{\"code\":401,\"error_code\":\"no_authorization\",\"msg\":\"x\"}",
            "401|application/json|{\"code\":401,\"error_code\":\"bad_jwt\",\"msg\":\"x\"}",
            "401|text/plain|Unauthorized",
            "401|NULL|",
            "403|application/json|{\"message\":\"Invalid API key\"}",
            "403|application/json|{\"error_code\":\"some_new_code\"}",
            "403|application/json|{\"error_code\":42}",
            "403|application/json|{\"error_code\":\"BAD_JWT\"}",
            "403|application/json|[]",
            "403|application/json|not json",
            "403|text/plain|forbidden",
            "403|NULL|",
            "403|text/plain|{\"error_code\":\"bad_jwt\"}"})
    void ambiguousAuthFailuresAreUnavailableNeverUnauthenticated(int status, String type, String body) {
        server.respond(status, type, body == null ? "" : body);

        EmailVerificationException e = verifyFailure();

        assertThat(e.reason()).isEqualTo(UNAVAILABLE);
        assertThat(e.category()).isEqualTo(EmailVerificationException.Category.AMBIGUOUS_AUTH);
        assertThat(e.getStatusCode().value()).isEqualTo(503);
    }

    @Test
    void ambiguousAuthIsLoggedAtErrorWithoutTheBody(CapturedOutput output) {
        server.respond(401, JSON_TYPE, "{\"message\":\"Invalid API key BODY-FRAGMENT-XYZ\"}");

        verifyFailure();

        assertThat(output.getAll()).contains("category=AMBIGUOUS_AUTH").contains("ERROR")
                .doesNotContain("BODY-FRAGMENT").doesNotContain(KEY).doesNotContain(TOKEN);
    }

    @ParameterizedTest
    @ValueSource(ints = {401, 403})
    void bannedErrorIsNotVerifiedOnlyOn403(int status) {
        server.respond(status, JSON_TYPE,
                "{\"code\":" + status + ",\"error_code\":\"user_banned\",\"msg\":\"User is banned\"}");

        EmailVerificationException e = verifyFailure();

        if (status == 403) {
            assertThat(e.reason()).isEqualTo(NOT_VERIFIED);
            assertThat(e.category()).isEqualTo(EmailVerificationException.Category.USER_BANNED);
        } else {
            assertThat(e.reason()).isEqualTo(UNAVAILABLE);
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {429, 500, 502, 503, 504})
    void throttlingAndServerErrorsAreUnavailable(int status) {
        server.respond(status, JSON_TYPE, "{\"msg\":\"try later\"}");

        assertThat(verifyReason()).isEqualTo(UNAVAILABLE);
    }

    @ParameterizedTest
    @ValueSource(ints = {400, 404, 409, 422, 204, 201, 202})
    void otherStatusesAreBadResponse(int status) {
        server.respond(status, JSON_TYPE, status == 204 ? "" : json(okUser()));

        assertThat(verifyReason()).isEqualTo(BAD_RESPONSE);
    }

    // ---- unexpected bodies --------------------------------------------------------------------------

    @ParameterizedTest
    @ValueSource(strings = {"[]", "[{\"id\":\"11111111-1111-1111-1111-111111111111\"}]", "\"user\"", "42", "null",
            "true", "", "{", "{\"id\":", "not json", "{} trailing", "{\"id\":\"a\",\"id\":\"b\"}"})
    void unexpectedOrInvalidJsonIsBadResponse(String body) {
        server.respond(200, JSON_TYPE, body);

        assertThat(verifyReason()).isEqualTo(BAD_RESPONSE);
    }

    @ParameterizedTest
    @ValueSource(strings = {"text/plain", "text/html", "application/jsonp", "application/xml", "application/json, text/plain"})
    void nonJsonContentTypeIsBadResponse(String contentType) {
        server.respond(200, contentType, json(okUser()));

        assertThat(verifyReason()).isEqualTo(BAD_RESPONSE);
    }

    @Test
    void missingContentTypeIsBadResponse() {
        server.respond(200, null, json(okUser()));

        assertThat(verifyReason()).isEqualTo(BAD_RESPONSE);
    }

    @Test
    void oversizedBodyIsRejected() {
        String padded = json(okUser()).replaceFirst("\\}$", ",\"pad\":\"" + "x".repeat(70_000) + "\"}");
        server.respond(200, JSON_TYPE, padded);

        assertThat(verifyReason()).isEqualTo(BAD_RESPONSE);
    }

    @Test
    void endlessBodyIsCutOffInsteadOfBuffered() {
        AtomicLong written = new AtomicLong();
        server.respond(exchange -> {
            exchange.getResponseHeaders().add("Content-Type", JSON_TYPE);
            exchange.sendResponseHeaders(200, 0); // chunked, unbounded
            byte[] chunk = new byte[8192];
            Arrays.fill(chunk, (byte) ' ');
            try (OutputStream out = exchange.getResponseBody()) {
                for (int i = 0; i < 32_768; i++) { // up to 256 MB if nobody stops us
                    out.write(chunk);
                    written.addAndGet(chunk.length);
                }
            } catch (IOException expected) {
                // the client cancelled and closed the connection
            }
        });
        long started = System.nanoTime();

        assertThat(verifyReason()).isEqualTo(BAD_RESPONSE);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(2));
        assertThat(written.get()).isLessThan(64L * 1024 * 1024);
    }

    // ---- network failures ---------------------------------------------------------------------------

    @Test
    void readTimeoutBeforeHeadersIsUnavailable() {
        server.respond(exchange -> Thread.sleep(3000));
        SupabaseEmailVerification slow = verifier(server.baseUrl(), Duration.ofMillis(300), 65536);
        long started = System.nanoTime();

        assertThat(reasonOf(() -> slow.verify(TOKEN, USER))).isEqualTo(UNAVAILABLE);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(2));
    }

    @Test
    void overallDeadlineAlsoCoversASlowBody() {
        server.respond(exchange -> {
            exchange.getResponseHeaders().add("Content-Type", JSON_TYPE);
            exchange.sendResponseHeaders(200, 0);
            OutputStream out = exchange.getResponseBody();
            out.write('{');
            out.flush();
            Thread.sleep(3000);
        });
        SupabaseEmailVerification slow = verifier(server.baseUrl(), Duration.ofMillis(300), 65536);
        long started = System.nanoTime();

        assertThat(reasonOf(() -> slow.verify(TOKEN, USER))).isEqualTo(UNAVAILABLE);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(2));
    }

    @Test
    void connectionFailureIsUnavailable() throws IOException {
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }
        SupabaseEmailVerification down = verifier("http://127.0.0.1:" + closedPort, Duration.ofSeconds(2), 65536);

        assertThat(reasonOf(() -> down.verify(TOKEN, USER))).isEqualTo(UNAVAILABLE);
    }

    @Test
    void connectionDroppedMidResponseIsUnavailable() {
        server.respond(exchange -> exchange.getRequestBody().close()); // closes without any response

        assertThat(verifyReason()).isEqualTo(UNAVAILABLE);
    }

    @ParameterizedTest
    @ValueSource(ints = {301, 302, 303, 307, 308})
    void redirectsAreNeverFollowedAndNeverForwardTheCredentials(int status) throws Exception {
        try (FakeSupabaseServer elsewhere = new FakeSupabaseServer()) {
            elsewhere.respond(200, JSON_TYPE, json(okUser()));
            server.respond(exchange -> {
                exchange.getResponseHeaders().add("Location", elsewhere.baseUrl() + "/auth/v1/user");
                exchange.sendResponseHeaders(status, -1);
                exchange.close();
            });

            assertThat(verifyReason()).isEqualTo(UNAVAILABLE);

            assertThat(server.requests()).hasSize(1);
            assertThat(elsewhere.requests()).isEmpty();
        }
    }

    // ---- request shape ------------------------------------------------------------------------------

    @Test
    void requestIsAGetToTheFixedPathWithBearerTokenAndPublishableKeyOnly() {
        server.respond(200, JSON_TYPE, json(okUser()));

        verifier().verify(TOKEN, USER);

        assertThat(server.requests()).hasSize(1);
        FakeSupabaseServer.Captured request = server.requests().get(0);
        assertThat(request.method()).isEqualTo("GET");
        assertThat(request.pathAndQuery()).isEqualTo("/auth/v1/user");
        assertThat(request.pathAndQuery()).doesNotContain(TOKEN).doesNotContain(KEY).doesNotContain("?");
        assertThat(request.headers()).containsEntry("authorization", "Bearer " + TOKEN)
                .containsEntry("apikey", KEY);
        assertThat(Set.copyOf(request.headers().keySet())).isSubsetOf(
                "authorization", "apikey", "accept", "host", "user-agent", "connection", "content-length");
    }

    @Test
    void onlyTheConfiguredBaseUrlIsUsed() {
        try (FakeSupabaseServer other = new FakeSupabaseServer()) {
            server.respond(200, JSON_TYPE, json(okUser()));
            SupabaseEmailVerification prefixed = verifier(server.baseUrl() + "/proj/", Duration.ofSeconds(2), 65536);

            assertThat(prefixed.endpoint().toString()).isEqualTo(server.baseUrl() + "/proj/auth/v1/user");
            prefixed.verify(TOKEN, USER);

            assertThat(server.requests().get(0).pathAndQuery()).isEqualTo("/proj/auth/v1/user");
            assertThat(other.requests()).isEmpty();
        }
    }

    @Test
    void endpointIsConsistentWithTheJwtIssuer() {
        AuthProperties auth = new AuthProperties("https://p.supabase.co/", null, null, false);

        SupabaseEmailVerification v = new SupabaseEmailVerification(auth,
                new EmailVerificationProperties(KEY, null, null, null));

        assertThat(v.endpoint().toString()).isEqualTo(auth.issuer() + "/user")
                .isEqualTo("https://p.supabase.co/auth/v1/user");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "a b", "tok\r\nX-Injected: 1", "tok\nen", "é", "a\u0000b"})
    void malformedTokensAreRejectedBeforeAnyRequest(String badToken) {
        assertThat(reasonOf(() -> verifier().verify(badToken, USER))).isEqualTo(UNAUTHENTICATED);
        assertThat(reasonOf(() -> verifier().verify(null, USER))).isEqualTo(UNAUTHENTICATED);
        assertThat(server.requests()).isEmpty();
    }

    @Test
    void notConfiguredFailsClosedAsUnavailable() {
        EmailVerification none = new NotConfiguredEmailVerification();

        assertThat(reasonOf(() -> none.verify(TOKEN, USER))).isEqualTo(UNAVAILABLE);
    }

    // ---- size and token boundaries ------------------------------------------------------------------

    private static String jsonOfExactly(int bytes) {
        Map<String, Object> user = okUser();
        user.put("pad", "");
        int missing = bytes - json(user).getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
        assertThat(missing).isPositive();
        user.put("pad", "x".repeat(missing));
        String result = json(user);
        assertThat(result.getBytes(java.nio.charset.StandardCharsets.UTF_8)).hasSize(bytes);
        return result;
    }

    @Test
    void bodyOfExactlyMaxResponseBytesIsAcceptedAndOneMoreIsRejected() {
        server.respond(200, JSON_TYPE, jsonOfExactly(2048));
        assertThat(verifier(server.baseUrl(), Duration.ofSeconds(2), 2048).verify(TOKEN, USER).email())
                .isEqualTo("alice@example.com");

        server.respond(200, JSON_TYPE, jsonOfExactly(2049));
        SupabaseEmailVerification v = verifier(server.baseUrl(), Duration.ofSeconds(2), 2048);
        EmailVerificationException e = org.junit.jupiter.api.Assertions.assertThrows(
                EmailVerificationException.class, () -> v.verify(TOKEN, USER));
        assertThat(e.reason()).isEqualTo(BAD_RESPONSE);
        assertThat(e.category()).isEqualTo(EmailVerificationException.Category.OVERSIZED);
    }

    @Test
    void tokenOf8192CharactersIsSentAnd8193IsRefusedLocally() {
        server.respond(200, JSON_TYPE, json(okUser()));
        String longest = "a".repeat(8192);

        assertThat(verifier().verify(longest, USER).email()).isEqualTo("alice@example.com");
        assertThat(server.requests()).hasSize(1);
        assertThat(server.requests().get(0).headers().get("authorization")).isEqualTo("Bearer " + longest);

        assertThat(reasonOf(() -> verifier().verify(longest + "a", USER))).isEqualTo(UNAUTHENTICATED);
        assertThat(server.requests()).hasSize(1);
    }

    // ---- timestamps with a fixed clock --------------------------------------------------------------

    private static final Instant NOW = Instant.parse("2026-06-01T12:00:00Z");

    private VerifiedEmail verifyAt(Instant now, Consumer<Map<String, Object>> mutation) {
        Map<String, Object> user = okUser();
        mutation.accept(user);
        server.respond(200, JSON_TYPE, json(user));
        return new SupabaseEmailVerification(new AuthProperties(server.baseUrl(), null, null, true),
                new EmailVerificationProperties(KEY, Duration.ofSeconds(1), Duration.ofSeconds(2), 65536),
                Clock.fixed(now, ZoneOffset.UTC)).verify(TOKEN, USER);
    }

    @Test
    void confirmedAtMayBeAtMostFiveMinutesAheadOfTheClock() {
        assertThat(verifyAt(NOW, u -> u.put("email_confirmed_at", NOW.plus(Duration.ofMinutes(5)).toString())).email())
                .isEqualTo("alice@example.com");
        assertThat(reasonOf(() -> verifyAt(NOW, u -> u.put("email_confirmed_at",
                NOW.plus(Duration.ofMinutes(5)).plusMillis(1).toString())))).isEqualTo(NOT_VERIFIED);
    }

    @Test
    void confirmedAtMustNotBeBefore2000() {
        assertThat(verifyAt(NOW, u -> u.put("email_confirmed_at", "2000-01-01T00:00:00Z")).email())
                .isEqualTo("alice@example.com");
        assertThat(reasonOf(() -> verifyAt(NOW, u -> u.put("email_confirmed_at", "1999-12-31T23:59:59.999Z"))))
                .isEqualTo(NOT_VERIFIED);
    }

    @Test
    void confirmedAtWithAnOffsetIsComparedAsAnInstant() {
        // 2026-06-01T13:59:00+02:00 is 11:59Z: in the past. 2026-06-01T07:10:00-05:00 is 12:10Z: 10 min ahead.
        assertThat(verifyAt(NOW, u -> u.put("email_confirmed_at", "2026-06-01T13:59:00+02:00")).email())
                .isEqualTo("alice@example.com");
        assertThat(reasonOf(() -> verifyAt(NOW, u -> u.put("email_confirmed_at", "2026-06-01T07:10:00-05:00"))))
                .isEqualTo(NOT_VERIFIED);
    }

    @Test
    void bannedUntilIsEvaluatedAgainstTheInjectedClock() {
        assertThat(reasonOf(() -> verifyAt(NOW, u -> u.put("banned_until", NOW.plusSeconds(1).toString()))))
                .isEqualTo(NOT_VERIFIED);
        assertThat(verifyAt(NOW, u -> u.put("banned_until", NOW.toString())).email()).isEqualTo("alice@example.com");
        assertThat(verifyAt(NOW, u -> u.put("banned_until", NOW.minusSeconds(1).toString())).email())
                .isEqualTo("alice@example.com");
    }

    // ---- unexpected HTTP client failures ------------------------------------------------------------

    /** Minimal HttpClient whose sendAsync is scripted by the test. */
    private static final class StubClient extends java.net.http.HttpClient {
        private final Function<java.net.http.HttpRequest, CompletableFuture<?>> onSend;

        StubClient(Function<java.net.http.HttpRequest, CompletableFuture<?>> onSend) {
            this.onSend = onSend;
        }

        @Override
        public java.util.Optional<java.net.CookieHandler> cookieHandler() {
            return java.util.Optional.empty();
        }

        @Override
        public java.util.Optional<Duration> connectTimeout() {
            return java.util.Optional.empty();
        }

        @Override
        public Redirect followRedirects() {
            return Redirect.NEVER;
        }

        @Override
        public java.util.Optional<java.net.ProxySelector> proxy() {
            return java.util.Optional.empty();
        }

        @Override
        public javax.net.ssl.SSLContext sslContext() {
            throw new UnsupportedOperationException();
        }

        @Override
        public javax.net.ssl.SSLParameters sslParameters() {
            return new javax.net.ssl.SSLParameters();
        }

        @Override
        public java.util.Optional<java.net.Authenticator> authenticator() {
            return java.util.Optional.empty();
        }

        @Override
        public Version version() {
            return Version.HTTP_1_1;
        }

        @Override
        public java.util.Optional<java.util.concurrent.Executor> executor() {
            return java.util.Optional.empty();
        }

        @Override
        public <T> java.net.http.HttpResponse<T> send(java.net.http.HttpRequest request,
                java.net.http.HttpResponse.BodyHandler<T> handler) {
            throw new UnsupportedOperationException();
        }

        @Override
        @SuppressWarnings("unchecked")
        public <T> CompletableFuture<java.net.http.HttpResponse<T>> sendAsync(java.net.http.HttpRequest request,
                java.net.http.HttpResponse.BodyHandler<T> handler) {
            return (CompletableFuture<java.net.http.HttpResponse<T>>) onSend.apply(request);
        }

        @Override
        public <T> CompletableFuture<java.net.http.HttpResponse<T>> sendAsync(java.net.http.HttpRequest request,
                java.net.http.HttpResponse.BodyHandler<T> handler,
                java.net.http.HttpResponse.PushPromiseHandler<T> pushHandler) {
            return sendAsync(request, handler);
        }
    }

    private static SupabaseEmailVerification stubbed(Duration read,
            Function<java.net.http.HttpRequest, CompletableFuture<?>> onSend) {
        return new SupabaseEmailVerification(new AuthProperties("http://127.0.0.1:1", null, null, true),
                new EmailVerificationProperties(KEY, Duration.ofSeconds(1), read, 65536), Clock.systemUTC(),
                new StubClient(onSend));
    }

    private static EmailVerificationException failureOf(SupabaseEmailVerification v) {
        try {
            v.verify(TOKEN, USER);
        } catch (EmailVerificationException e) {
            return e;
        }
        throw new AssertionError("expected an EmailVerificationException");
    }

    static Stream<java.util.function.Supplier<RuntimeException>> environmentFailuresBeforeDispatch() {
        return Stream.of(
                () -> new IllegalArgumentException("SECRET-MESSAGE-XYZ"),
                () -> new SecurityException("SECRET-MESSAGE-XYZ"),
                () -> new UnsupportedOperationException("SECRET-MESSAGE-XYZ"),
                () -> new java.io.UncheckedIOException(new IOException("SECRET-MESSAGE-XYZ")),
                () -> new java.util.concurrent.RejectedExecutionException("SECRET-MESSAGE-XYZ"));
    }

    @ParameterizedTest
    @MethodSource("environmentFailuresBeforeDispatch")
    void environmentFamiliesThrownWhileDispatchingFailClosedAsUnavailable(
            java.util.function.Supplier<RuntimeException> failure, CapturedOutput output) {
        SupabaseEmailVerification v = stubbed(Duration.ofSeconds(1), request -> {
            throw failure.get();
        });

        EmailVerificationException e = failureOf(v);

        assertThat(e.reason()).isEqualTo(UNAVAILABLE);
        assertThat(e.category()).isEqualTo(EmailVerificationException.Category.CLIENT_SETUP);
        assertThat(e.getCause()).isNull();
        assertThat(e.getStatusCode().value()).isEqualTo(503);
        assertThat(output.getAll()).contains("category=CLIENT_SETUP").contains(failure.get().getClass().getSimpleName())
                .doesNotContain("SECRET-MESSAGE").doesNotContain(TOKEN).doesNotContain(KEY);
    }

    @ParameterizedTest
    @ValueSource(classes = {NullPointerException.class, IllegalStateException.class, ClassCastException.class,
            ArithmeticException.class})
    void programmingErrorsAreNotMaskedAndNeverBecomeSuccess(Class<? extends RuntimeException> type) {
        SupabaseEmailVerification v = stubbed(Duration.ofSeconds(1), request -> {
            try {
                throw type.getDeclaredConstructor().newInstance();
            } catch (ReflectiveOperationException e) {
                throw new AssertionError(e);
            }
        });

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> v.verify(TOKEN, USER))
                .isInstanceOf(type).isNotInstanceOf(EmailVerificationException.class);
    }

    @Test
    void invalidHeaderValueInTheKeyFailsRequestConstructionAsUnavailableWithoutLeaking(CapturedOutput output) {
        String badKey = "sb_publishable_leak-me\nX-Injected: 1"; // validate() would refuse it; here it reaches the JDK
        SupabaseEmailVerification v = new SupabaseEmailVerification(
                new AuthProperties(server.baseUrl(), null, null, true),
                new EmailVerificationProperties(badKey, Duration.ofSeconds(1), Duration.ofSeconds(2), 65536));

        EmailVerificationException e = failureOf(v);

        assertThat(e.reason()).isEqualTo(UNAVAILABLE);
        assertThat(e.category()).isEqualTo(EmailVerificationException.Category.CLIENT_SETUP);
        assertThat(server.requests()).isEmpty();
        assertThat(output.getAll()).contains("IllegalArgumentException").doesNotContain("leak-me")
                .doesNotContain("X-Injected").doesNotContain(TOKEN);
    }

    static Stream<org.junit.jupiter.params.provider.Arguments> futureFailures() {
        return Stream.of(
                args(new java.net.UnknownHostException("host-secret"), EmailVerificationException.Category.DNS),
                args(new java.net.ConnectException("host-secret"), EmailVerificationException.Category.CONNECT),
                args(new javax.net.ssl.SSLHandshakeException("host-secret"), EmailVerificationException.Category.TLS),
                args(new java.net.http.HttpTimeoutException("host-secret"), EmailVerificationException.Category.TIMEOUT),
                args(new java.net.http.HttpConnectTimeoutException("host-secret"),
                        EmailVerificationException.Category.TIMEOUT),
                args(new java.util.concurrent.TimeoutException("host-secret"),
                        EmailVerificationException.Category.TIMEOUT),
                args(new IOException("host-secret"), EmailVerificationException.Category.IO),
                args(new java.util.concurrent.CompletionException(new java.net.UnknownHostException("host-secret")),
                        EmailVerificationException.Category.DNS),
                args(new IllegalStateException("host-secret"), EmailVerificationException.Category.UNEXPECTED),
                args(new Exception("host-secret"), EmailVerificationException.Category.UNEXPECTED));
    }

    private static org.junit.jupiter.params.provider.Arguments args(Throwable failure,
            EmailVerificationException.Category category) {
        return org.junit.jupiter.params.provider.Arguments.of(failure, category);
    }

    @ParameterizedTest
    @MethodSource("futureFailures")
    void failuresDeliveredThroughTheFutureAreClassifiedFromTheirClass(Throwable failure,
            EmailVerificationException.Category expected, CapturedOutput output) {
        SupabaseEmailVerification v = stubbed(Duration.ofSeconds(1),
                request -> CompletableFuture.failedFuture(failure));

        EmailVerificationException e = failureOf(v);

        assertThat(e.reason()).isEqualTo(UNAVAILABLE);
        assertThat(e.category()).isEqualTo(expected);
        assertThat(e.getCause()).isNull();
        assertThat(output.getAll()).contains("category=" + expected).doesNotContain("host-secret");
    }

    @Test
    void anErrorInsideTheFutureIsRethrownNotSwallowed() {
        SupabaseEmailVerification v = stubbed(Duration.ofSeconds(1),
                request -> CompletableFuture.failedFuture(new LinkageError("boom")));

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> v.verify(TOKEN, USER))
                .isInstanceOf(LinkageError.class);
    }

    @Test
    void aFutureCancelledBySomeoneElseFailsClosed() {
        SupabaseEmailVerification v = stubbed(Duration.ofSeconds(1), request -> {
            CompletableFuture<Object> cancelled = new CompletableFuture<>();
            cancelled.cancel(true);
            return cancelled;
        });

        EmailVerificationException e = failureOf(v);

        assertThat(e.reason()).isEqualTo(UNAVAILABLE);
        assertThat(e.category()).isEqualTo(EmailVerificationException.Category.UNEXPECTED);
    }

    @Test
    void timeoutCancelsTheInFlightRequest() {
        CompletableFuture<Object> pending = new CompletableFuture<>();
        SupabaseEmailVerification v = stubbed(Duration.ofMillis(200), request -> pending);

        EmailVerificationException e = failureOf(v);

        assertThat(e.reason()).isEqualTo(UNAVAILABLE);
        assertThat(e.category()).isEqualTo(EmailVerificationException.Category.TIMEOUT);
        assertThat(pending.isCancelled()).isTrue();
    }

    @Test
    void alreadyInterruptedThreadFailsClosedKeepsTheFlagAndCancelsTheRequest() {
        CompletableFuture<Object> pending = new CompletableFuture<>();
        SupabaseEmailVerification v = stubbed(Duration.ofSeconds(5), request -> pending);
        Thread.currentThread().interrupt();
        EmailVerificationException e;
        boolean flagKept;
        try {
            e = failureOf(v);
            flagKept = Thread.currentThread().isInterrupted();
        } finally {
            Thread.interrupted(); // never leak the flag into other tests
        }

        assertThat(e.reason()).isEqualTo(UNAVAILABLE);
        assertThat(e.category()).isEqualTo(EmailVerificationException.Category.INTERRUPTED);
        assertThat(flagKept).isTrue();
        assertThat(pending.isCancelled()).isTrue();
    }

    @Test
    void interruptWhileWaitingFailsClosedKeepsTheFlagAndCancelsTheRequest() throws Exception {
        CompletableFuture<Object> pending = new CompletableFuture<>();
        SupabaseEmailVerification v = stubbed(Duration.ofSeconds(10), request -> pending);
        java.util.concurrent.atomic.AtomicReference<EmailVerificationException> failure =
                new java.util.concurrent.atomic.AtomicReference<>();
        java.util.concurrent.atomic.AtomicBoolean flag = new java.util.concurrent.atomic.AtomicBoolean();
        Thread worker = new Thread(() -> {
            failure.set(failureOf(v));
            flag.set(Thread.currentThread().isInterrupted());
        });
        worker.start();
        Thread.sleep(200);
        worker.interrupt();
        worker.join(3000);

        assertThat(worker.isAlive()).isFalse();
        assertThat(failure.get().reason()).isEqualTo(UNAVAILABLE);
        assertThat(failure.get().category()).isEqualTo(EmailVerificationException.Category.INTERRUPTED);
        assertThat(flag.get()).isTrue();
        assertThat(pending.isCancelled()).isTrue();
    }

    @Test
    void interruptedRealRequestIsCancelledAndFailsClosed() {
        server.respond(exchange -> Thread.sleep(2000));
        Thread.currentThread().interrupt();
        EmailVerificationException e;
        try {
            e = failureOf(verifier());
        } finally {
            Thread.interrupted();
        }

        assertThat(e.reason()).isEqualTo(UNAVAILABLE);
    }

    // ---- diagnostic categories ----------------------------------------------------------------------

    @Test
    void classifyPicksTheMostSpecificCategoryFromExceptionClassesAlone() {
        assertThat(SupabaseEmailVerification.classify(new java.net.UnknownHostException("x")))
                .isEqualTo(EmailVerificationException.Category.DNS);
        // JDK wraps unresolved hosts as ConnectException: DNS must win over CONNECT
        assertThat(SupabaseEmailVerification.classify(new java.net.ConnectException("x")
                .initCause(new java.nio.channels.UnresolvedAddressException())))
                .isEqualTo(EmailVerificationException.Category.DNS);
        assertThat(SupabaseEmailVerification.classify(new java.net.http.HttpConnectTimeoutException("x")
                .initCause(new java.net.ConnectException("y"))))
                .isEqualTo(EmailVerificationException.Category.TIMEOUT);
        assertThat(SupabaseEmailVerification.classify(new IOException("x", new javax.net.ssl.SSLException("y"))))
                .isEqualTo(EmailVerificationException.Category.TLS);
        assertThat(SupabaseEmailVerification.classify(new java.net.NoRouteToHostException("x")))
                .isEqualTo(EmailVerificationException.Category.CONNECT);
        assertThat(SupabaseEmailVerification.classify(new RuntimeException("x"))).isEqualTo(EmailVerificationException.Category.UNKNOWN);
        assertThat(SupabaseEmailVerification.classify(null)).isEqualTo(EmailVerificationException.Category.UNKNOWN);
    }

    @Test
    void classifyIsBoundedOnCyclicCauseChains() {
        Exception a = new Exception("a");
        Exception b = new Exception("b", a);
        a.initCause(b);

        assertThat(SupabaseEmailVerification.classify(a)).isEqualTo(EmailVerificationException.Category.UNKNOWN);
    }

    @Test
    void refusedConnectionIsLoggedAsConnectWithoutHostOrPort(CapturedOutput output) throws IOException {
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }

        EmailVerificationException e = failureOf(verifier("http://127.0.0.1:" + closedPort, Duration.ofSeconds(2), 65536));

        assertThat(e.reason()).isEqualTo(UNAVAILABLE);
        assertThat(e.category()).isEqualTo(EmailVerificationException.Category.CONNECT);
        assertThat(output.getAll()).contains("category=CONNECT").doesNotContain("127.0.0.1")
                .doesNotContain(String.valueOf(closedPort)).doesNotContain("Connection refused");
    }

    @Test
    void timeoutIsLoggedAsTimeout(CapturedOutput output) {
        server.respond(exchange -> Thread.sleep(3000));

        EmailVerificationException e = failureOf(verifier(server.baseUrl(), Duration.ofMillis(300), 65536));

        assertThat(e.category()).isEqualTo(EmailVerificationException.Category.TIMEOUT);
        assertThat(output.getAll()).contains("category=TIMEOUT").doesNotContain("127.0.0.1");
    }

    @Test
    void tlsFailureIsReportedAsTlsWhenThePeerAnswersInPlainText(CapturedOutput output) throws Exception {
        // A raw socket that answers the TLS ClientHello with plain HTTP text and hangs up: no network involved.
        try (ServerSocket plain = new ServerSocket(0, 1, java.net.InetAddress.getLoopbackAddress())) {
            Thread acceptor = new Thread(() -> {
                try (java.net.Socket socket = plain.accept()) {
                    socket.getOutputStream().write("HTTP/1.1 400 Bad Request\r\n\r\n".getBytes());
                    socket.getOutputStream().flush();
                    Thread.sleep(500);
                } catch (Exception ignored) {
                    // the client may already be gone
                }
            });
            acceptor.setDaemon(true);
            acceptor.start();
            SupabaseEmailVerification v = verifier("https://127.0.0.1:" + plain.getLocalPort(),
                    Duration.ofSeconds(2), 65536);

            EmailVerificationException e = failureOf(v);

            assertThat(e.reason()).isEqualTo(UNAVAILABLE);
            assertThat(e.category()).isEqualTo(EmailVerificationException.Category.TLS);
            assertThat(output.getAll()).contains("category=TLS").doesNotContain("127.0.0.1")
                    .doesNotContain(TOKEN).doesNotContain(KEY);
        }
    }

    @Test
    void httpStatusCategoriesDoNotChangeThePublicReasons() {
        for (Object[] row : new Object[][] {
                {429, UNAVAILABLE, EmailVerificationException.Category.RATE_LIMITED},
                {500, UNAVAILABLE, EmailVerificationException.Category.SERVER_ERROR},
                {302, UNAVAILABLE, EmailVerificationException.Category.REDIRECT},
                {404, BAD_RESPONSE, EmailVerificationException.Category.HTTP_STATUS}}) {
            server.respond((int) row[0], JSON_TYPE, "{}");

            EmailVerificationException e = verifyFailure();

            assertThat(e.reason()).isEqualTo(row[1]);
            assertThat(e.category()).isEqualTo(row[2]);
        }
    }

    @Test
    void parseAndIdMismatchCategories() {
        server.respond(200, JSON_TYPE, "not json");
        assertThat(verifyFailure().category()).isEqualTo(EmailVerificationException.Category.PARSE);

        Map<String, Object> other = okUser();
        other.put("id", "22222222-2222-2222-2222-222222222222");
        server.respond(200, JSON_TYPE, json(other));
        assertThat(verifyFailure().category()).isEqualTo(EmailVerificationException.Category.ID_MISMATCH);

        Map<String, Object> anonymous = okUser();
        anonymous.put("is_anonymous", true);
        server.respond(200, JSON_TYPE, json(anonymous));
        assertThat(verifyFailure().category()).isEqualTo(EmailVerificationException.Category.ACCOUNT_STATE);
    }

    @Test
    void categoryIsNeverPartOfTheProblemResponse() {
        server.respond(401, JSON_TYPE, "{}");

        EmailVerificationException e = verifyFailure();

        String visible = e.getMessage() + "|" + e + "|" + e.getBody();
        assertThat(visible).doesNotContain("AMBIGUOUS").doesNotContain("category");
        assertThat(e.getStatusCode().value()).isEqualTo(503);
    }

    // ---- no leaks -----------------------------------------------------------------------------------

    @Test
    void connectionTimeoutAndMisconfiguredKeyScenariosLeakNothingToLogsOrExceptions(CapturedOutput output)
            throws IOException {
        List<EmailVerificationException> thrown = new java.util.ArrayList<>();
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }
        String leakyBody = "{\"error_code\":\"invalid_api_key\",\"message\":\"Invalid API key BODY-FRAGMENT-XYZ "
                + "leaky.person@example.com " + KEY + "\"}";
        for (int status : new int[] {401, 403}) {
            server.respond(status, JSON_TYPE, leakyBody);
            thrown.add(verifyFailure());
        }
        server.respond(exchange -> Thread.sleep(3000));
        thrown.add(failureOf(verifier(server.baseUrl(), Duration.ofMillis(300), 65536)));
        thrown.add(failureOf(verifier("http://127.0.0.1:" + closedPort, Duration.ofSeconds(2), 65536)));
        thrown.add(failureOf(verifier("https://127.0.0.1:" + server.port(), Duration.ofSeconds(2), 65536)));

        for (EmailVerificationException e : thrown) {
            String visible = e.getMessage() + "|" + e + "|" + e.getBody();
            assertThat(e.getCause()).isNull();
            assertThat(visible).doesNotContain(TOKEN).doesNotContain(KEY).doesNotContain("leaky.person")
                    .doesNotContain("BODY-FRAGMENT").doesNotContain("127.0.0.1");
        }
        assertThat(output.getAll()).contains("category=AMBIGUOUS_AUTH").contains("category=TIMEOUT")
                .contains("category=CONNECT")
                .doesNotContain(TOKEN).doesNotContain(KEY).doesNotContain("leaky.person")
                .doesNotContain("BODY-FRAGMENT").doesNotContain("eyJhbGci").doesNotContain("127.0.0.1")
                .doesNotContain("invalid_api_key");
    }

    @Test
    void neitherLogsNorExceptionsLeakSecretsOrSupabaseData(CapturedOutput output) {
        String leakyBody = "{\"id\":\"" + USER + "\",\"email\":\"leaky.person@example.com\",\"msg\":\"BODY-FRAGMENT-XYZ\"}";
        List<EmailVerificationException> thrown = new java.util.ArrayList<>();
        String[][] scenarios = {
                {"200", JSON_TYPE, leakyBody.replace(USER.toString(), "22222222-2222-2222-2222-222222222222")},
                {"200", "text/plain", leakyBody},
                {"200", JSON_TYPE, "not json BODY-FRAGMENT-XYZ leaky.person@example.com"},
                {"500", JSON_TYPE, leakyBody},
                {"400", JSON_TYPE, leakyBody},
                {"401", JSON_TYPE, leakyBody},
                {"403", JSON_TYPE, leakyBody},
                {"200", JSON_TYPE, leakyBody},
        };
        for (String[] s : scenarios) {
            server.respond(Integer.parseInt(s[0]), s[1], s[2]);
            try {
                verifier().verify(TOKEN, USER);
            } catch (EmailVerificationException e) {
                thrown.add(e);
            }
        }

        assertThat(thrown).hasSize(scenarios.length);
        for (EmailVerificationException e : thrown) {
            String visible = e.getMessage() + "|" + e + "|" + e.getBody() + "|" + e.reason();
            assertThat(e.getCause()).isNull();
            assertThat(visible).doesNotContain(TOKEN).doesNotContain(KEY).doesNotContain("leaky.person")
                    .doesNotContain("BODY-FRAGMENT").doesNotContain("127.0.0.1").doesNotContain(USER.toString());
        }
        assertThat(output.getAll()).contains("Email verification failed") // log capture works
                .doesNotContain(TOKEN).doesNotContain(KEY).doesNotContain("leaky.person")
                .doesNotContain("BODY-FRAGMENT").doesNotContain("eyJhbGci");
    }
}
