package com.tripsync.ai;

import static com.tripsync.ai.AiTestSupport.FAKE_KEY;
import static com.tripsync.ai.AiTestSupport.REQUEST;
import static com.tripsync.ai.AiTestSupport.SECRET_INPUT;
import static com.tripsync.ai.AiTestSupport.SECRET_INSTRUCTION;
import static com.tripsync.ai.AiTestSupport.USAGE;
import static com.tripsync.ai.AiTestSupport.completed;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.tripsync.ai.AiProviderException.Category;
import java.io.IOException;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The HTTP exchange with the provider, against an in-process server on 127.0.0.1. */
class GeminiAiProviderTest {

    @FunctionalInterface
    private interface Handler {
        void handle(HttpExchange exchange) throws Exception;
    }

    private record Seen(String method, URI uri, String key, String revision, String type, String body) {
    }

    private static final String OUTPUT = "{\"picks\":[{\"id\":\"a\"}]}";

    private HttpServer server;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final List<Seen> requests = new CopyOnWriteArrayList<>();
    private volatile Handler handler = reply(200, "application/json", completed(OUTPUT));

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(executor);
        server.createContext("/", exchange -> {
            requests.add(new Seen(exchange.getRequestMethod(), exchange.getRequestURI(),
                    exchange.getRequestHeaders().getFirst("x-goog-api-key"),
                    exchange.getRequestHeaders().getFirst("Api-Revision"),
                    exchange.getRequestHeaders().getFirst("Content-Type"),
                    new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)));
            try {
                handler.handle(exchange);
            } catch (Exception e) {
                exchange.close();
            }
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
        executor.shutdownNow();
    }

    private static Handler reply(int status, String contentType, String body) {
        return exchange -> {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", contentType);
            exchange.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        };
    }

    private static Handler json(int status, String body) {
        return reply(status, "application/json; charset=UTF-8", body);
    }

    private URI endpoint() {
        return URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1beta/interactions");
    }

    private GeminiAiProvider provider(AiTestSupport.Props props) {
        return new GeminiAiProvider(props.build(), endpoint());
    }

    private AiResult send() {
        return provider(new AiTestSupport.Props()).prepare(REQUEST).send();
    }

    /** The failure, which must carry nothing that could hold the key, the request or the answer. */
    private static AiProviderException failureOf(Runnable call) {
        AiProviderException failure = catchThrowableOfType(AiProviderException.class, call::run);
        assertThat(failure).isNotNull();
        StringWriter trace = new StringWriter();
        failure.printStackTrace(new PrintWriter(trace));
        assertThat(failure.getCause()).isNull();
        assertThat(failure.getSuppressed()).isEmpty();
        assertThat(trace.toString()).doesNotContain(FAKE_KEY, SECRET_INPUT, SECRET_INSTRUCTION, "provider-detail");
        return failure;
    }

    private AiProviderException failure() {
        return failureOf(this::send);
    }

    @Test
    void sendsOnePostWithTheDocumentedBodyAndTheKeyOnlyInItsHeader() {
        AiProvider.Call call = provider(new AiTestSupport.Props()).prepare(REQUEST);
        assertThat(requests).as("preparing sends nothing").isEmpty();

        AiResult result = call.send();

        assertThat(requests).hasSize(1);
        Seen seen = requests.get(0);
        assertThat(seen.method()).isEqualTo("POST");
        assertThat(seen.uri().toString()).isEqualTo("/v1beta/interactions");
        assertThat(seen.key()).isEqualTo(FAKE_KEY);
        assertThat(seen.revision()).isEqualTo("2026-05-20");
        assertThat(seen.type()).isEqualTo("application/json");
        assertThat(seen.body()).doesNotContain(FAKE_KEY);
        assertThat(call.requestBytes()).isEqualTo(seen.body().getBytes(StandardCharsets.UTF_8).length);

        JsonNode body = JsonMapper.builder().build().readTree(seen.body());
        assertThat(body.propertyNames()).containsExactly(
                "model", "system_instruction", "input", "store", "response_format", "generation_config");
        assertThat(body.get("model").asString()).isEqualTo("gemini-3.5-flash-lite");
        assertThat(body.get("system_instruction").asString()).isEqualTo(SECRET_INSTRUCTION);
        assertThat(body.get("input").asString()).isEqualTo(SECRET_INPUT);
        assertThat(body.get("store").isBoolean() && !body.get("store").booleanValue()).isTrue();
        assertThat(body.get("response_format").toString()).isEqualTo("{\"type\":\"text\","
                + "\"mime_type\":\"application/json\",\"schema\":{\"type\":\"object\",\"properties\":{\"picks\":{"
                + "\"type\":\"array\",\"items\":{\"type\":\"object\",\"properties\":{\"id\":{\"type\":\"string\","
                + "\"enum\":[\"a\",\"b\"]}},\"required\":[\"id\"],\"additionalProperties\":false},\"minItems\":0,"
                + "\"maxItems\":2}},\"required\":[\"picks\"],\"additionalProperties\":false}}");
        assertThat(body.get("generation_config").toString())
                .isEqualTo("{\"max_output_tokens\":4096,\"thinking_level\":\"minimal\"}");

        assertThat(result.output().toString()).isEqualTo(OUTPUT);
        assertThat(result.usage()).isEqualTo(new AiUsage(100, 20, 5, 125));
        assertThat(result.toString()).doesNotContain("picks");
        assertThat(REQUEST.toString()).doesNotContain(SECRET_INPUT, SECRET_INSTRUCTION);
    }

    @Test
    void theModelAndTheLimitsAreConfigurableAndABlankThinkingLevelIsLeftOut() {
        AiTestSupport.Props props = new AiTestSupport.Props();
        props.model = "gemini-3.8-flash";
        props.thinking = "";
        props.maxOutput = 128;

        provider(props).prepare(REQUEST).send();

        assertThat(requests.get(0).body()).contains("\"model\":\"gemini-3.8-flash\"",
                "\"generation_config\":{\"max_output_tokens\":128}");
    }

    @Test
    void aPreparedRequestIsSentOnlyOnce() {
        AiProvider.Call call = provider(new AiTestSupport.Props()).prepare(REQUEST);
        call.send();

        assertThatThrownBy(call::send).isInstanceOf(IllegalStateException.class);
        assertThat(requests).hasSize(1);
    }

    @Test
    void anOversizedRequestIsNeverSent() {
        AiTestSupport.Props props = new AiTestSupport.Props();
        props.maxRequest = 1024;
        AiRequest large = new AiRequest("x", "é".repeat(600), AiTestSupport.SCHEMA);

        assertThat(failureOf(() -> provider(props).prepare(large)).category()).isEqualTo(Category.REQUEST_TOO_LARGE);
        assertThat(requests).isEmpty();
    }

    @Test
    void aKeyThatCannotBeAHeaderFailsWithoutQuotingIt() {
        AiTestSupport.Props props = new AiTestSupport.Props();
        props.key = FAKE_KEY + "\nsecond-line";

        assertThat(failureOf(() -> provider(props).prepare(REQUEST)).category()).isEqualTo(Category.CLIENT_SETUP);
        assertThat(requests).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({
        "400, invalid_request, REQUEST_REJECTED",
        "401, authentication, KEY_REJECTED",
        "403, permission_denied, KEY_REJECTED",
        "402, payment_required, BILLING",
        "404, model_not_found, MODEL_UNAVAILABLE",
        "429, rate_limit_exceeded, RATE_LIMITED",
        "429, too_many_requests, RATE_LIMITED",
        "429, quota_exceeded, QUOTA_EXHAUSTED",
        "500, api_error, SERVER_ERROR",
        "503, service_unavailable, SERVER_ERROR",
        "504, deadline_exceeded, TIMEOUT",
        "413, invalid_request, REQUEST_REJECTED",
        "202, ignored, UNEXPECTED_STATUS",
        "408, ignored, UNEXPECTED_STATUS",
        "409, ignored, UNEXPECTED_STATUS",
        "499, ignored, UNEXPECTED_STATUS",
        "400, safety, REFUSED",
        "400, prohibited_content, REFUSED",
        "400, content_blocked, REFUSED"
    })
    void statusesAndErrorCodesBecomeCategoriesAndAreNeverRetried(int status, String code, Category expected) {
        handler = json(status, "{\"error\":{\"code\":\"" + code + "\",\"message\":\"provider-detail " + FAKE_KEY
                + "\"}}");

        AiProviderException failure = failure();

        assertThat(failure.category()).isEqualTo(expected);
        assertThat(failure.usage()).isNull();
        assertThat(requests).hasSize(1);
    }

    @Test
    void aServerErrorSaysItsStatusCodeAndRequestId() {
        handler = exchange -> {
            exchange.getResponseHeaders().add("x-request-id", "req-123");
            json(503, "{\"error\":{\"code\":\"service_unavailable\",\"message\":\"provider-detail\"}}").handle(exchange);
        };

        assertThat(failure().diagnostics())
                .isEqualTo(new AiDiagnostics(503, null, "service_unavailable", "req-123"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"failed", "cancelled"})
    void aFailedInteractionIsToldApartFromAServerStatus(String status) {
        handler = json(200, "{\"id\":\"int_9\",\"status\":\"" + status + "\",\"usage\":" + AiTestSupport.USAGE + "}");

        AiProviderException failure = failure();

        assertThat(failure.category()).isEqualTo(Category.SERVER_ERROR);
        assertThat(failure.diagnostics()).isEqualTo(new AiDiagnostics(200, status, null, "int_9"));
        assertThat(failure.usage()).isNotNull();
    }

    @Test
    void diagnosticsNeverCarryTextOrTheKey() {
        handler = exchange -> {
            exchange.getResponseHeaders().add("x-request-id", FAKE_KEY);
            json(500, "{\"id\":\"two words\",\"status\":\"provider-detail " + FAKE_KEY
                    + "\",\"error\":{\"code\":\"provider-detail " + SECRET_INPUT + "\"}}").handle(exchange);
        };

        AiDiagnostics known = failure().diagnostics();

        assertThat(known).isEqualTo(new AiDiagnostics(500, null, null, null));
    }

    @Test
    void aDeadlineHasNoStatus() {
        handler = exchange -> Thread.sleep(1_000);
        AiTestSupport.Props props = new AiTestSupport.Props();
        props.timeout = Duration.ofMillis(200);

        AiProviderException failure = failureOf(() -> provider(props).prepare(REQUEST).send());

        assertThat(failure.category()).isEqualTo(Category.TIMEOUT);
        assertThat(failure.diagnostics()).isEqualTo(AiDiagnostics.NONE);
    }

    @ParameterizedTest
    @CsvSource({"30, 30", "0, 1", "999999999, 86400", "'Wed, 21 Oct 2026 07:28:00 GMT',", "-1,", "'',"})
    void theProvidersWaitIsReadWhenItIsANumberOfSeconds(String header, Long expected) {
        handler = exchange -> {
            exchange.getResponseHeaders().add("Retry-After", header);
            exchange.sendResponseHeaders(429, -1);
            exchange.close();
        };

        AiProviderException failure = failure();

        assertThat(failure.category()).isEqualTo(Category.RATE_LIMITED);
        assertThat(failure.retryAfterSeconds()).isEqualTo(expected);
    }

    @ParameterizedTest
    @ValueSource(strings = {"not json", "[]", "\"text\""})
    void anErrorWithAnUnreadableBodyStillHasItsStatus(String body) {
        handler = json(503, body);

        assertThat(failure().category()).isEqualTo(Category.SERVER_ERROR);
    }

    @Test
    void aRedirectIsNotFollowed() {
        handler = exchange -> {
            exchange.getResponseHeaders().add("Location", "/elsewhere");
            exchange.sendResponseHeaders(307, -1);
            exchange.close();
        };

        assertThat(failure().category()).isEqualTo(Category.REDIRECT);
        assertThat(requests).hasSize(1);
    }

    @Test
    void anOversizedAnswerIsCutOff() {
        AiTestSupport.Props props = new AiTestSupport.Props();
        props.maxResponse = 1024;
        handler = json(200, completed("x".repeat(5000)));

        assertThat(failureOf(() -> provider(props).prepare(REQUEST).send()).category()).isEqualTo(Category.OVERSIZED);
    }

    @Test
    void anAnswerOfExactlyTheLimitIsRead() {
        String body = completed(OUTPUT);
        AiTestSupport.Props props = new AiTestSupport.Props();
        props.maxResponse = 1024;
        handler = json(200, body + " ".repeat(1024 - body.length()));

        assertThat(provider(props).prepare(REQUEST).send().output().toString()).isEqualTo(OUTPUT);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "not json", "", "[]", "{}", "{\"status\":\"in_progress\"}", "{\"status\":\"requires_action\"}",
        "{\"status\":\"completed\"}", "{\"status\":\"completed\",\"steps\":{}}",
        "{\"status\":\"completed\",\"steps\":[{\"type\":\"model_output\"}]}",
        "{\"status\":\"completed\",\"steps\":[{\"type\":\"model_output\",\"content\":[{\"type\":\"image\"}]}]}",
        "{\"status\":\"completed\",\"status\":\"completed\",\"steps\":[]}",
        "{\"status\":\"completed\",\"steps\":[]} {}"
    })
    void anUndocumentedEnvelopeIsMalformed(String body) {
        handler = json(200, body);

        assertThat(failure().category()).isEqualTo(Category.MALFORMED);
    }

    @Test
    void anAnswerThatIsNotJsonByItsTypeIsMalformed() {
        handler = reply(200, "text/html", completed(OUTPUT));

        assertThat(failure().category()).isEqualTo(Category.MALFORMED);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "I cannot help with that. provider-detail",
        "```json\n{\"picks\":[]}\n```",
        "{\"picks\":[]} trailing",
        "{\"picks\":[],\"picks\":[]}",
        "[]",
        "null",
        "{}",
        "{\"picks\":\"a\"}",
        "{\"picks\":[{\"id\":\"c\"}]}",
        "{\"picks\":[{\"id\":1}]}",
        "{\"picks\":[{}]}",
        "{\"picks\":[{\"id\":\"a\",\"extra\":true}]}",
        "{\"picks\":[],\"extra\":1}",
        "{\"picks\":[{\"id\":\"a\"},{\"id\":\"b\"},{\"id\":\"a\"}]}",
        "{\"picks\":[{\"id\":\"a\"}"
    })
    void textThatIsNotJsonOfTheShapeIsRejectedWithItsTokensCounted(String text) {
        handler = json(200, completed(text));

        AiProviderException failure = failure();

        assertThat(failure.category()).isEqualTo(Category.INVALID_OUTPUT);
        assertThat(failure.usage()).isEqualTo(new AiUsage(100, 20, 5, 125));
    }

    @Test
    void textSplitIntoPartsIsJoined() {
        handler = json(200, "{\"status\":\"completed\",\"steps\":[{\"type\":\"user_input\"},"
                + "{\"type\":\"model_output\",\"content\":[{\"type\":\"text\",\"text\":\"{\\\"picks\\\":\"},"
                + "{\"type\":\"text\",\"text\":\"[]}\"}]}]}");

        AiResult result = send();

        assertThat(result.output().toString()).isEqualTo("{\"picks\":[]}");
        assertThat(result.usage()).isNull();
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "{\"status\":\"incomplete\",\"usage\":%s} | TRUNCATED",
        "{\"status\":\"failed\",\"usage\":%s} | SERVER_ERROR",
        "{\"status\":\"requires_continuation\",\"usage\":%s} | TRUNCATED",
        "{\"status\":\"cancelled\",\"usage\":%s} | SERVER_ERROR",
        "{\"status\":\"failed\",\"errors\":[{\"code\":\"safety\"}],\"usage\":%s} | REFUSED",
        "{\"status\":\"completed\",\"errors\":[{\"code\":\"recitation\"}],\"usage\":%s} | REFUSED",
        "{\"status\":\"incomplete\",\"error\":{\"code\":\"blocklist\"},\"usage\":%s} | REFUSED",
        "{\"status\":\"completed\",\"steps\":[],\"usage\":%s} | NO_OUTPUT",
        "{\"status\":\"completed\",\"steps\":[{\"type\":\"thought\"}],\"usage\":%s} | NO_OUTPUT"
    })
    void anAnswerWithoutAUsableOutputSaysWhyAndKeepsItsTokenCount(String body, Category expected) {
        handler = json(200, body.formatted(USAGE));

        AiProviderException failure = failure();

        assertThat(failure.category()).isEqualTo(expected);
        assertThat(failure.usage()).isEqualTo(new AiUsage(100, 20, 5, 125));
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "null", "[]", "{}", "{\"total_input_tokens\":1}", "{\"total_input_tokens\":-1,\"total_output_tokens\":1}",
        "{\"total_input_tokens\":1.5,\"total_output_tokens\":1}",
        "{\"total_input_tokens\":\"1\",\"total_output_tokens\":1}",
        "{\"total_input_tokens\":1,\"total_output_tokens\":1,\"total_tokens\":99999999999999999999}",
        "{\"total_input_tokens\":1,\"total_output_tokens\":100000001}"
    })
    void usageThatCannotBeBelievedIsReportedAsUnknown(String usage) {
        handler = json(200, completed(OUTPUT).replace(USAGE, usage));

        assertThat(send().usage()).isNull();
    }

    @Test
    void usageMayLeaveOutThoughtsAndTotal() {
        handler = json(200, completed(OUTPUT).replace(USAGE,
                "{\"total_input_tokens\":7,\"total_output_tokens\":3}"));

        assertThat(send().usage()).isEqualTo(new AiUsage(7, 3, 0, 0));
        assertThat(send().usage().charged()).isEqualTo(10);
    }

    @Test
    void oneDeadlineCoversTheHeaders() {
        CountDownLatch release = new CountDownLatch(1);
        handler = exchange -> release.await(10, TimeUnit.SECONDS);
        AiTestSupport.Props props = new AiTestSupport.Props();
        props.timeout = Duration.ofMillis(300);

        long started = System.nanoTime();
        assertThat(failureOf(() -> provider(props).prepare(REQUEST).send()).category()).isEqualTo(Category.TIMEOUT);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(5));
        assertThat(requests).hasSize(1);
        release.countDown();
    }

    @Test
    void oneDeadlineCoversABodyThatNeverEnds() {
        CountDownLatch release = new CountDownLatch(1);
        handler = exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody().write('{');
            exchange.getResponseBody().flush();
            release.await(10, TimeUnit.SECONDS);
        };
        AiTestSupport.Props props = new AiTestSupport.Props();
        props.timeout = Duration.ofMillis(300);

        assertThat(failureOf(() -> provider(props).prepare(REQUEST).send()).category()).isEqualTo(Category.TIMEOUT);
        release.countDown();
    }

    @Test
    void aConnectionClosedWithoutAnAnswerIsANetworkFailureAndIsNotSentAgain() {
        handler = HttpExchange::close;

        assertThat(failure().category()).isEqualTo(Category.NETWORK);
        assertThat(requests).hasSize(1);
    }

    @Test
    void anInterruptedCallKeepsTheInterrupt() {
        AiProvider.Call call = provider(new AiTestSupport.Props()).prepare(REQUEST);
        Thread.currentThread().interrupt();
        try {
            assertThat(failureOf(call::send).category()).isEqualTo(Category.INTERRUPTED);
            assertThat(Thread.currentThread().isInterrupted()).isTrue();
        } finally {
            Thread.interrupted();
        }
    }

    @Test
    void theRealAddressIsTheDocumentedOne() {
        assertThat(GeminiAiProvider.ENDPOINT.toString())
                .isEqualTo("https://generativelanguage.googleapis.com/v1beta/interactions");
    }
}
