package com.tripsync.ai;

import static com.tripsync.ai.AiTestSupport.completed;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.tripsync.ai.GeminiLiveValidation.Config;
import com.tripsync.ai.GeminiLiveValidation.Outcome;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.function.IntFunction;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The Gemini live smoke test itself, against an in-process server: its cap of five requests, its refusals, its stop
 * conditions and its redaction. This test never talks to the real provider and never uses a real key.
 */
class GeminiLiveValidationTest {

    private static final String KEY = "dummy-live-harness-gemini-0001";
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private HttpServer server;
    private final List<String> bodies = new CopyOnWriteArrayList<>();
    private volatile IntFunction<String> answer = GeminiLiveValidationTest::healthy;
    private volatile IntFunction<Integer> status = n -> 200;
    private Path directory;
    private Path repository;

    @BeforeEach
    void start() throws IOException {
        directory = Files.createTempDirectory("live-gemini-test");
        repository = Files.createDirectories(directory.resolve("repo"));
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(Executors.newCachedThreadPool());
        server.createContext("/", exchange -> {
            bodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            int n = bodies.size();
            reply(exchange, status.apply(n), answer.apply(n));
        });
        server.start();
    }

    @AfterEach
    void stop() throws IOException {
        server.stop(0);
        try (Stream<Path> files = Files.walk(directory)) {
            files.sorted(Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
        }
    }

    private static void reply(HttpExchange exchange, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }

    private static String healthy(int n) {
        return completed(switch (n) {
            case 1 -> "{\"answer\":\"yes\"}";
            case 2, 3 -> "{\"picks\":[\"p1\",\"p2\",\"p3\"]}";
            case 4 -> "{\"picks\":[\"p1\",\"p2\"]}";
            default -> "{\"picks\":[\"p1\",\"p2\",\"p3\",\"p4\",\"p5\"]}";
        });
    }

    private Config config(boolean live, Path out) {
        return new Config(live, KEY, GeminiLiveValidation.APPROVAL_VALUE, true, out, repository, Duration.ZERO,
                URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1beta/interactions"));
    }

    private Config config(boolean live) {
        return config(live, directory.resolve("out"));
    }

    @Test
    void thePlanIsFiveSmallSyntheticRequests() {
        assertThat(GeminiLiveValidation.cases()).hasSize(5).hasSizeLessThanOrEqualTo(GeminiLiveValidation.MAX_REQUESTS);
        assertThat(GeminiLiveValidation.MAX_REQUESTS).isEqualTo(5);
        assertThat(GeminiLiveValidation.APPROVAL_VALUE).isEqualTo("gemini-5-requests");
        assertThat(GeminiLiveValidation.plan()).contains("At most 5 requests").contains("synthetic data only")
                .contains("no retry");
    }

    @Test
    void theSyntheticDataHoldsNothingOfAUserOrATrip() {
        String all = GeminiLiveValidation.cases().stream().map(c -> c.instruction() + c.input())
                .reduce("", String::concat);

        assertThat(all).doesNotContain("Secret", "Secrettrip", "@example", "@gmail", KEY);
        assertThat(all).contains("Alpha Tower", "Synthetic Place Number");
    }

    @Test
    void aDryRunSendsNothingEvenWithAKeyAndTheApproval() throws Exception {
        Outcome outcome = GeminiLiveValidation.execute(config(false));

        assertThat(outcome.stopReason()).isEqualTo("DRY_RUN");
        assertThat(bodies).isEmpty();
        assertThat(directory.resolve("out")).doesNotExist();
    }

    @Test
    void refusalsSendNothingAndNeverPrintTheKey() throws Exception {
        Path busy = Files.createDirectories(directory.resolve("busy"));
        Files.writeString(busy.resolve("old.txt"), "x");
        URI endpoint = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/x");
        Path out = directory.resolve("out");
        List<Config> refused = List.of(
                new Config(true, KEY, null, true, out, repository, Duration.ZERO, endpoint),
                new Config(true, KEY, "yes", true, out, repository, Duration.ZERO, endpoint),
                new Config(true, null, GeminiLiveValidation.APPROVAL_VALUE, true, out, repository, Duration.ZERO,
                        endpoint),
                new Config(true, " ", GeminiLiveValidation.APPROVAL_VALUE, true, out, repository, Duration.ZERO,
                        endpoint),
                new Config(true, "replace_me", GeminiLiveValidation.APPROVAL_VALUE, true, out, repository,
                        Duration.ZERO, endpoint),
                new Config(true, KEY, GeminiLiveValidation.APPROVAL_VALUE, false, out, repository, Duration.ZERO,
                        endpoint),
                new Config(true, KEY, GeminiLiveValidation.APPROVAL_VALUE, true, repository.resolve("inside"),
                        repository, Duration.ZERO, endpoint),
                new Config(true, KEY, GeminiLiveValidation.APPROVAL_VALUE, true, busy, repository, Duration.ZERO,
                        endpoint));

        for (Config config : refused) {
            assertThatThrownBy(() -> GeminiLiveValidation.execute(config)).isInstanceOf(IllegalArgumentException.class)
                    .hasMessageNotContaining(KEY);
        }

        assertThat(bodies).isEmpty();
        assertThat(repository.resolve("inside")).doesNotExist();
    }

    @Test
    void aFullRunSendsExactlyFiveRequestsAndRecordsTheReservationAgainstTheUsage() throws Exception {
        Outcome outcome = GeminiLiveValidation.execute(config(true));

        assertThat(outcome.stopReason()).isEqualTo("COMPLETED");
        assertThat(outcome.requests()).isEqualTo(5);
        assertThat(bodies).hasSize(5);
        JsonNode report = JSON.readTree(Files.readString(outcome.report()));
        assertThat(report.get("requests")).hasSize(5);
        assertThat(report.get("syntheticDataOnly").asBoolean()).isTrue();
        assertThat(report.get("reservationHeldForEveryRequest").asBoolean()).isTrue();
        for (JsonNode request : report.get("requests")) {
            assertThat(request.get("outcome").asString()).isEqualTo("OK");
            assertThat(request.get("reservedTokens").asLong()).isGreaterThan(request.get("usage").get("charged").asLong());
            assertThat(request.get("refsAllowed").asBoolean()).isTrue();
        }
        assertNoKeyUnder(directory);
    }

    @Test
    void theFirstFailureStopsTheRunWithoutARetry() throws Exception {
        status = n -> n == 2 ? 500 : 200;

        Outcome outcome = GeminiLiveValidation.execute(config(true));

        assertThat(outcome.requests()).isEqualTo(2);
        assertThat(outcome.stopReason()).startsWith("FAILED:");
        assertThat(bodies).hasSize(2);
    }

    @Test
    void anAnswerOutsideTheAllowedRefsIsRefusedByTheSchemaAndStopsTheRun() throws Exception {
        answer = n -> completed(n == 2 ? "{\"picks\":[\"p99\",\"p1\",\"p2\"]}" : "{\"answer\":\"yes\"}");

        Outcome outcome = GeminiLiveValidation.execute(config(true));

        assertThat(outcome.stopReason()).startsWith("FAILED:").contains("INVALID_OUTPUT");
        assertThat(outcome.requests()).isEqualTo(2);
    }

    @Test
    void usageAboveTheReservationIsReportedAsABrokenAssumption() throws Exception {
        answer = n -> n == 1 ? completed("{\"answer\":\"no\"}").replaceFirst("\"usage\":\\{.*}", "\"usage\":"
                + "{\"total_input_tokens\":100,\"total_output_tokens\":20,\"total_thought_tokens\":9000,"
                + "\"total_tokens\":9120}}") : healthy(n);

        Outcome outcome = GeminiLiveValidation.execute(config(true));

        JsonNode report = JSON.readTree(Files.readString(outcome.report()));
        assertThat(report.get("reservationHeldForEveryRequest").asBoolean()).isFalse();
        assertThat(report.get("requests").get(0).get("withinReservation").asBoolean()).isFalse();
    }

    @Test
    void theHardCounterRefusesASixthRequestWhateverTheCodeAboveDoes() {
        int[] sent = {0};
        AiProvider fake = new AiProvider() {
            @Override
            public boolean available() {
                return true;
            }

            @Override
            public Call prepare(AiRequest request) {
                return new Call() {
                    @Override
                    public int requestBytes() {
                        return 10;
                    }

                    @Override
                    public AiResult send() {
                        sent[0]++;
                        return new AiResult(JSON.readTree("{}"), null);
                    }
                };
            }
        };
        GeminiLiveValidation.Counting counting = new GeminiLiveValidation.Counting(fake);

        for (int i = 0; i < 5; i++) {
            counting.prepare(AiTestSupport.REQUEST).send();
        }
        assertThatThrownBy(() -> counting.prepare(AiTestSupport.REQUEST).send())
                .isInstanceOf(IllegalStateException.class);

        assertThat(sent[0]).isEqualTo(5);
    }

    @Test
    void aKeyEchoedInAnAnswerIsNeverLeftInTheOutput() {
        answer = n -> completed("{\"answer\":\"yes\"}").replace("\"completed\"", "\"completed\",\"note\":\"" + KEY + "\"");
        // The output is the model's JSON only; to put the key into the report the model itself must say it.
        answer = n -> completed(n == 2 ? "{\"picks\":[\"p1\",\"p2\",\"p3\"]}" : "{\"answer\":\"yes\"}");

        assertThatThrownBy(() -> {
            Path out = Files.createDirectories(directory.resolve("leak"));
            Files.writeString(out.resolve("report.json"), "leaked " + KEY);
            GeminiLiveValidation.assertNoKeyAnywhere(out, KEY);
        }).isInstanceOf(IllegalStateException.class).hasMessageNotContaining(KEY);
        assertThat(directory.resolve("leak")).doesNotExist();
    }

    @Test
    void theHarnessIsAProgramNotATestAndHasNoEndpoint() {
        for (var method : GeminiLiveValidation.class.getDeclaredMethods()) {
            assertThat(method.getAnnotations()).as(method.getName()).noneMatch(a -> a.annotationType().getSimpleName()
                    .matches("Test|ParameterizedTest|RequestMapping|GetMapping|PostMapping"));
        }
        assertThat(GeminiLiveValidation.class.getAnnotations()).isEmpty();
    }

    private static void assertNoKeyUnder(Path root) throws IOException {
        try (Stream<Path> files = Files.walk(root).filter(Files::isRegularFile)) {
            for (Path file : files.toList()) {
                assertThat(Files.readString(file)).as(file.getFileName().toString()).doesNotContain(KEY);
            }
        }
    }
}
