package com.tripsync.auth;

import static com.tripsync.auth.EmailVerificationException.Reason.BAD_RESPONSE;
import static com.tripsync.auth.EmailVerificationException.Reason.NOT_VERIFIED;
import static com.tripsync.auth.EmailVerificationException.Reason.UNAUTHENTICATED;
import static com.tripsync.auth.EmailVerificationException.Reason.UNAVAILABLE;

import com.tripsync.auth.EmailVerificationException.Category;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodySubscriber;
import java.net.http.HttpTimeoutException;
import java.nio.ByteBuffer;
import java.nio.channels.UnresolvedAddressException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;
import javax.net.ssl.SSLException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * {@link EmailVerification} backed by Supabase Auth {@code GET {SUPABASE_URL}/auth/v1/user}.
 *
 * <p>Trust model. The caller's access token is sent as {@code Authorization: Bearer} (identifies the user)
 * and the PUBLISHABLE key as {@code apikey} (identifies our project to the API gateway). A secret or
 * service_role key is never used. A {@link VerifiedEmail} is returned only if ALL hold:
 * <ol>
 *   <li>HTTP 200 with a single {@code application/json} Content-Type and a body of at most
 *       {@code maxResponseBytes}, parsed as a JSON object;</li>
 *   <li>{@code id} is a canonical UUID equal to the locally validated JWT {@code sub};</li>
 *   <li>{@code deleted_at} is absent/null and {@code banned_until} is absent/null or already in the past
 *       (a non-null value that is not a parseable timestamp counts as banned);</li>
 *   <li>{@code is_anonymous} is present, boolean and false;</li>
 *   <li>{@code email_confirmed_at} is a parseable timestamp that is not implausible: not later than now + 5
 *       minutes (clock skew) and not before 2000-01-01 (Supabase did not exist; zero/epoch values are corrupt
 *       data). It is the only confirmation evidence: it is set by Supabase Auth itself when the address is
 *       confirmed. {@code confirmed_at} is deliberately ignored: it is a backward-compat field that is also set
 *       when only the PHONE is confirmed. {@code user_metadata} (client-writable) and {@code app_metadata}
 *       (including {@code email_verified}) are never evidence;</li>
 *   <li>{@code email} is usable per {@link EmailRules}. It is the CURRENT confirmed address; a pending
 *       {@code new_email} (email change awaiting confirmation) is ignored, and never returned.</li>
 * </ol>
 * The email returned is the one Supabase reports, normalized, never the JWT/client one.
 *
 * <p>Outcome table (public {@link EmailVerificationException.Reason}, internal
 * {@link EmailVerificationException.Category}). Status codes and error_code strings are BELIEVED from the
 * upstream supabase/auth source and docs as of 2026-11-23 and have NOT been tested against the live project
 * (see docs/supabase-email-verification-check.md for what must be confirmed by hand):
 * <pre>
 * response                                                 Reason          Category
 * 200 + all rules                                          verified        -
 * 200 + id missing/mismatch, bad JSON/types/content type   BAD_RESPONSE    PARSE / ID_MISMATCH
 * 200 + body larger than maxResponseBytes                  BAD_RESPONSE    OVERSIZED
 * 200 + no/implausible confirmation, anonymous, banned,
 *       deleted, unusable email                            NOT_VERIFIED    ACCOUNT_STATE
 * 403 error_code user_banned                               NOT_VERIFIED    USER_BANNED
 * 403 error_code bad_jwt | session_not_found |
 *     session_expired | user_not_found                     UNAUTHENTICATED SESSION_INVALID
 * 401/403 anything else (no/other error_code, gateway
 *     text, invalid/rotated/wrong apikey, 401 no_auth.)    UNAVAILABLE     AMBIGUOUS_AUTH
 * 429                                                      UNAVAILABLE     RATE_LIMITED
 * 5xx                                                      UNAVAILABLE     SERVER_ERROR
 * 3xx (never followed)                                     UNAVAILABLE     REDIRECT
 * any other status                                         BAD_RESPONSE    HTTP_STATUS
 * timeout / network / TLS / DNS / client failure           UNAVAILABLE     TIMEOUT, CONNECT, DNS, TLS, IO,
 *                                                                          CLIENT_SETUP, UNEXPECTED
 * thread interrupted (flag restored)                       UNAVAILABLE     INTERRUPTED
 * malformed token (before any request)                     UNAUTHENTICATED INVALID_INPUT
 * </pre>
 * The key rule: only a response that RELIABLY says "this user's session/token is invalid" is UNAUTHENTICATED,
 * because the client reacts to that by discarding its local session. A 401/403 that could equally be caused by
 * OUR configuration (wrong, rotated or revoked publishable key, gateway rejection) or by Supabase availability
 * must not invalidate users, so it fails closed as UNAVAILABLE (503) and is logged at ERROR with category
 * AMBIGUOUS_AUTH. GoTrue itself answers 403 + error_code for the token problems in the table (believed from
 * source: internal/api/auth.go); a rejection of the apikey is produced by the API gateway, not by GoTrue, and is
 * believed not to carry those codes (UNVERIFIED), so it lands in AMBIGUOUS_AUTH.
 *
 * <p>Unexpected HTTP client failures policy. Building the request and calling {@code sendAsync} can throw
 * before any I/O. Only the JDK exception families that legitimately arise from the environment or
 * configuration are caught there ({@link IllegalArgumentException}, e.g. an unusable header value or URI,
 * {@link SecurityException}, {@link UnsupportedOperationException}, {@link UncheckedIOException},
 * {@link RejectedExecutionException}) and become UNAVAILABLE/CLIENT_SETUP, logged at ERROR with the exception
 * class simple name only. Everything else thrown synchronously (NullPointerException, ClassCastException,
 * IllegalStateException, ...) is a programming error and is deliberately NOT caught: it propagates, the global
 * handler renders a generic 500 (no leak) and the stack trace stays available to developers; masking it as a
 * 503 would hide bugs. Either way a failed verification is never treated as success. Failures delivered through
 * the future (IOException family, timeouts) are classified from the exception CLASS; an unrecognised cause
 * there (it arrives wrapped, off the caller's thread, so there is no meaningful frame to propagate from)
 * becomes UNAVAILABLE/UNEXPECTED logged at ERROR with class name only; an {@link Error} is rethrown.
 * Interruption restores the interrupt flag and fails closed; the in-flight request is cancelled on timeout,
 * interruption and failure.
 *
 * <p>No caching, no retries, no transaction (callers must not hold one), no redirects (the Authorization
 * header can therefore never be forwarded to another host). The URL is the validated Supabase base URL
 * plus a fixed path; nothing user-supplied reaches it. Logs contain only reason, category and exception
 * class names: never tokens, keys, emails, URLs, messages, causes or response bodies.
 */
final class SupabaseEmailVerification implements EmailVerification {

    private static final Logger log = LoggerFactory.getLogger(SupabaseEmailVerification.class);

    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    /** JWT alphabet only: refuses CR/LF, spaces and anything else that could break out of the header. */
    private static final Pattern TOKEN_FORMAT = Pattern.compile("[A-Za-z0-9._~+/=-]{1,8192}");

    /** Supabase Auth did not exist before 2020; anything before 2000 (epoch, zero values) is corrupt data. */
    private static final Instant EARLIEST_PLAUSIBLE = Instant.parse("2000-01-01T00:00:00Z");
    private static final Duration FUTURE_SKEW = Duration.ofMinutes(5);

    /** Supabase Auth (GoTrue) error codes that unambiguously mean the user's token/session is no good. */
    private static final Set<String> SESSION_INVALID_CODES =
            Set.of("bad_jwt", "session_not_found", "session_expired", "user_not_found");

    private static final int MAX_CAUSE_DEPTH = 8;

    private final HttpClient client;
    private final Clock clock;
    private final URI endpoint;
    private final String publishableKey;
    private final Duration readTimeout;
    private final int maxResponseBytes;

    /** Both arguments must already be validated. Endpoint = issuer + "/user" = SUPABASE_URL/auth/v1/user. */
    SupabaseEmailVerification(AuthProperties auth, EmailVerificationProperties props) {
        this(auth, props, Clock.systemUTC());
    }

    SupabaseEmailVerification(AuthProperties auth, EmailVerificationProperties props, Clock clock) {
        this(auth, props, clock, HttpClient.newBuilder()
                .connectTimeout(props.connectTimeout())
                .followRedirects(HttpClient.Redirect.NEVER)
                .version(HttpClient.Version.HTTP_1_1)
                .build());
    }

    /** Test seam: lets tests supply an HttpClient that fails in ways a real one rarely does. */
    SupabaseEmailVerification(AuthProperties auth, EmailVerificationProperties props, Clock clock,
            HttpClient client) {
        this.endpoint = URI.create(auth.issuer() + "/user");
        this.publishableKey = props.publishableKey();
        this.readTimeout = props.readTimeout();
        this.maxResponseBytes = props.maxResponseBytes();
        this.clock = clock;
        this.client = client;
    }

    URI endpoint() {
        return endpoint;
    }

    @Override
    public VerifiedEmail verify(String accessToken, UUID expectedUserId) {
        if (accessToken == null || expectedUserId == null || !TOKEN_FORMAT.matcher(accessToken).matches()) {
            throw fail(UNAUTHENTICATED, Category.INVALID_INPUT, null);
        }
        return interpret(await(dispatch(accessToken)), expectedUserId);
    }

    /** Builds and starts the request. Only environment/config exception families are caught, see class doc. */
    private CompletableFuture<HttpResponse<byte[]>> dispatch(String accessToken) {
        try {
            HttpRequest request = HttpRequest.newBuilder(endpoint)
                    .timeout(readTimeout)
                    .header("Authorization", "Bearer " + accessToken)
                    .header("apikey", publishableKey)
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            return client.sendAsync(request, info -> new BoundedBody(maxResponseBytes));
        } catch (IllegalArgumentException | SecurityException | UnsupportedOperationException
                | UncheckedIOException | RejectedExecutionException e) {
            throw fail(UNAVAILABLE, Category.CLIENT_SETUP, e);
        }
    }

    /** Bounded in time (overall deadline) and in size (BoundedBody cancels after max+1 bytes). */
    private HttpResponse<byte[]> await(CompletableFuture<HttpResponse<byte[]>> call) {
        try {
            return call.get(readTimeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            call.cancel(true);
            throw fail(UNAVAILABLE, Category.TIMEOUT, e);
        } catch (InterruptedException e) {
            call.cancel(true);
            Thread.currentThread().interrupt();
            throw fail(UNAVAILABLE, Category.INTERRUPTED, null);
        } catch (CancellationException e) {
            throw fail(UNAVAILABLE, Category.UNEXPECTED, e);
        } catch (ExecutionException e) {
            call.cancel(true);
            Throwable cause = unwrap(e);
            if (cause instanceof Error error) {
                throw error;
            }
            Category category = classify(cause);
            throw fail(UNAVAILABLE, category == Category.UNKNOWN ? Category.UNEXPECTED : category, cause);
        }
    }

    private static Throwable unwrap(Throwable error) {
        Throwable current = error;
        for (int i = 0; i < MAX_CAUSE_DEPTH
                && (current instanceof ExecutionException || current instanceof CompletionException)
                && current.getCause() != null; i++) {
            current = current.getCause();
        }
        return current;
    }

    /**
     * Network diagnostic category from exception CLASSES only (never messages), most specific first across
     * the (bounded) cause chain: DNS, TLS, TIMEOUT, CONNECT, then any other IOException as IO; UNKNOWN otherwise.
     */
    static Category classify(Throwable error) {
        Category best = Category.UNKNOWN;
        Throwable current = error;
        for (int i = 0; i < MAX_CAUSE_DEPTH && current != null; i++, current = current.getCause()) {
            Category here = classifyOne(current);
            if (here != Category.UNKNOWN && (best == Category.UNKNOWN || here.ordinal() < best.ordinal())) {
                best = here;
            }
        }
        return best;
    }

    /** Order of the enum constants DNS &lt; TLS &lt; TIMEOUT &lt; CONNECT &lt; IO is the specificity order. */
    private static Category classifyOne(Throwable t) {
        if (t instanceof UnknownHostException || t instanceof UnresolvedAddressException) {
            return Category.DNS;
        }
        if (t instanceof SSLException) {
            return Category.TLS;
        }
        if (t instanceof HttpTimeoutException || t instanceof TimeoutException) {
            return Category.TIMEOUT;
        }
        if (t instanceof ConnectException || t instanceof NoRouteToHostException) {
            return Category.CONNECT;
        }
        if (t instanceof IOException) {
            return Category.IO;
        }
        return Category.UNKNOWN;
    }

    private VerifiedEmail interpret(HttpResponse<byte[]> response, UUID expectedUserId) {
        int status = response.statusCode();
        if (status == 200) {
            return interpretUser(response, expectedUserId);
        }
        if (status == 401 || status == 403) {
            String code = errorCode(response);
            if (status == 403 && "user_banned".equals(code)) {
                throw fail(NOT_VERIFIED, Category.USER_BANNED, null);
            }
            if (status == 403 && code != null && SESSION_INVALID_CODES.contains(code)) {
                throw fail(UNAUTHENTICATED, Category.SESSION_INVALID, null);
            }
            // May be OUR key (wrong/rotated) or the gateway: never make the client drop the user's session.
            throw fail(UNAVAILABLE, Category.AMBIGUOUS_AUTH, null);
        }
        if (status == 429) {
            throw fail(UNAVAILABLE, Category.RATE_LIMITED, null);
        }
        if (status >= 500) {
            throw fail(UNAVAILABLE, Category.SERVER_ERROR, null);
        }
        if (status >= 300 && status < 400) {
            throw fail(UNAVAILABLE, Category.REDIRECT, null);
        }
        throw fail(BAD_RESPONSE, Category.HTTP_STATUS, null);
    }

    private VerifiedEmail interpretUser(HttpResponse<byte[]> response, UUID expectedUserId) {
        if (response.body().length > maxResponseBytes) {
            throw fail(BAD_RESPONSE, Category.OVERSIZED, null);
        }
        if (!isJson(response)) {
            throw fail(BAD_RESPONSE, Category.PARSE, null);
        }
        JsonNode root;
        try {
            root = JSON.readTree(response.body());
        } catch (RuntimeException e) {
            throw fail(BAD_RESPONSE, Category.PARSE, null);
        }
        if (root == null || !root.isObject()) {
            throw fail(BAD_RESPONSE, Category.PARSE, null);
        }

        UUID id = canonicalUuid(root.get("id"));
        if (id == null) {
            throw fail(BAD_RESPONSE, Category.PARSE, null);
        }
        if (!id.equals(expectedUserId)) {
            throw fail(BAD_RESPONSE, Category.ID_MISMATCH, null);
        }
        Instant now = clock.instant();
        if (isPresent(root.get("deleted_at"))) {
            throw fail(NOT_VERIFIED, Category.ACCOUNT_STATE, null);
        }
        JsonNode bannedUntil = root.get("banned_until");
        if (isPresent(bannedUntil)) {
            Instant until = parseInstant(bannedUntil);
            if (until == null || now.isBefore(until)) {
                throw fail(NOT_VERIFIED, Category.ACCOUNT_STATE, null); // banned, or a ban we cannot read
            }
        }
        JsonNode anonymous = root.get("is_anonymous");
        if (anonymous == null || !anonymous.isBoolean()) {
            throw fail(BAD_RESPONSE, Category.PARSE, null);
        }
        if (anonymous.asBoolean()) {
            throw fail(NOT_VERIFIED, Category.ACCOUNT_STATE, null);
        }
        JsonNode confirmedAt = root.get("email_confirmed_at");
        Instant confirmed = isPresent(confirmedAt) ? parseInstant(confirmedAt) : null;
        if (confirmed == null || confirmed.isBefore(EARLIEST_PLAUSIBLE) || confirmed.isAfter(now.plus(FUTURE_SKEW))) {
            throw fail(NOT_VERIFIED, Category.ACCOUNT_STATE, null);
        }
        JsonNode emailNode = root.get("email");
        if (!isPresent(emailNode)) {
            throw fail(NOT_VERIFIED, Category.ACCOUNT_STATE, null);
        }
        if (!emailNode.isString()) {
            throw fail(BAD_RESPONSE, Category.PARSE, null);
        }
        String email = EmailRules.normalizeOrNull(emailNode.asString());
        if (email == null) {
            throw fail(NOT_VERIFIED, Category.ACCOUNT_STATE, null);
        }
        return new VerifiedEmail(id, email);
    }

    /**
     * The {@code error_code} of a 401/403 body, only when the body is a bounded JSON object with a string
     * error_code; null otherwise. The body itself is never logged and the code is only compared against
     * fixed constants.
     */
    private String errorCode(HttpResponse<byte[]> response) {
        byte[] body = response.body();
        if (body.length == 0 || body.length > maxResponseBytes || !isJson(response)) {
            return null;
        }
        try {
            JsonNode root = JSON.readTree(body);
            JsonNode code = root == null ? null : root.get("error_code");
            return code != null && code.isString() ? code.asString() : null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static boolean isJson(HttpResponse<?> response) {
        var values = response.headers().allValues("Content-Type");
        if (values.size() != 1) {
            return false;
        }
        String type = values.get(0);
        int semicolon = type.indexOf(';');
        return "application/json".equalsIgnoreCase((semicolon < 0 ? type : type.substring(0, semicolon)).strip());
    }

    private static boolean isPresent(JsonNode node) {
        return node != null && !node.isNull() && !node.isMissingNode();
    }

    /** UUID.fromString is lenient ("1-1-1-1-1"); only the canonical 36-char form is accepted. */
    private static UUID canonicalUuid(JsonNode node) {
        if (node == null || !node.isString()) {
            return null;
        }
        String text = node.asString();
        try {
            UUID uuid = UUID.fromString(text);
            return uuid.toString().equalsIgnoreCase(text) ? uuid : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** RFC 3339 / ISO offset date-time text, else null (also for non-text nodes). */
    private static Instant parseInstant(JsonNode node) {
        if (node == null || !node.isString()) {
            return null;
        }
        try {
            return OffsetDateTime.parse(node.asString()).toInstant();
        } catch (DateTimeParseException e) {
            return null;
        }
    }

    /**
     * Logs reason, category and (only the simple CLASS name of) the cause, never anything message-like.
     * ERROR is reserved for causes an operator must act on: a probably wrong key, a client we could not
     * even build a request with, an unrecognised failure.
     */
    private static EmailVerificationException fail(EmailVerificationException.Reason reason, Category category,
            Throwable cause) {
        String causeClass = cause == null ? "-" : simpleName(cause);
        switch (category) {
            case AMBIGUOUS_AUTH, CLIENT_SETUP, UNEXPECTED -> log.error(
                    "Email verification failed: reason={} category={} cause={}", reason, category, causeClass);
            default -> {
                if (reason == UNAVAILABLE || reason == BAD_RESPONSE) {
                    log.warn("Email verification failed: reason={} category={} cause={}", reason, category,
                            causeClass);
                } else {
                    log.debug("Email verification failed: reason={} category={}", reason, category);
                }
            }
        }
        return new EmailVerificationException(reason, category);
    }

    private static String simpleName(Throwable t) {
        String name = t.getClass().getSimpleName();
        return name.isEmpty() ? "anonymous" : name;
    }

    /**
     * Collects at most {@code limit + 1} bytes and cancels the stream as soon as the limit is exceeded, so
     * an oversized or endless body is never buffered. The caller detects overflow via length &gt; limit.
     */
    private static final class BoundedBody implements BodySubscriber<byte[]> {

        private final int limit;
        private final ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        private final CompletableFuture<byte[]> result = new CompletableFuture<>();
        private Flow.Subscription subscription;
        private boolean done;

        BoundedBody(int limit) {
            this.limit = limit;
        }

        @Override
        public void onSubscribe(Flow.Subscription subscription) {
            this.subscription = subscription;
            subscription.request(1);
        }

        @Override
        public void onNext(List<ByteBuffer> items) {
            if (done) {
                return;
            }
            for (ByteBuffer item : items) {
                int take = Math.min(item.remaining(), limit + 1 - buffer.size());
                byte[] chunk = new byte[take];
                item.get(chunk);
                buffer.write(chunk, 0, take);
                if (buffer.size() > limit) {
                    done = true;
                    subscription.cancel();
                    result.complete(buffer.toByteArray());
                    return;
                }
            }
            subscription.request(1);
        }

        @Override
        public void onError(Throwable error) {
            if (!done) {
                done = true;
                result.completeExceptionally(error);
            }
        }

        @Override
        public void onComplete() {
            if (!done) {
                done = true;
                result.complete(buffer.toByteArray());
            }
        }

        @Override
        public java.util.concurrent.CompletionStage<byte[]> getBody() {
            return result;
        }
    }
}
