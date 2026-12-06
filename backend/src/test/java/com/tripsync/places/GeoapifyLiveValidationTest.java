package com.tripsync.places;

import static com.tripsync.places.CandidateTestSupport.CREDIT;
import static com.tripsync.places.CandidateTestSupport.city;
import static com.tripsync.places.CandidateTestSupport.collection;
import static com.tripsync.places.CandidateTestSupport.feature;
import static com.tripsync.places.CandidateTestSupport.results;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.tripsync.places.GeoapifyLiveValidation.Config;
import com.tripsync.places.GeoapifyLiveValidation.Outcome;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.function.IntFunction;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The live validation harness itself, against an in-process server: its caps, its refusals, its stop conditions and its
 * redaction. This test never talks to the real provider, and the harness is never started by it with a real key.
 */
class GeoapifyLiveValidationTest {

    private static final String KEY = "dummy-live-harness-key-0001";
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private HttpServer server;
    private final List<String> seen = new CopyOnWriteArrayList<>();
    private final List<String> keyHeaders = new CopyOnWriteArrayList<>();
    /** What each kind of request is answered with, by the number of the request. */
    private volatile IntFunction<String> placesAnswer = n -> places(20, true);
    private volatile java.util.function.BiFunction<Integer, String, String> geocodingAnswer =
            (n, query) -> results(city(destinationOf(query), countryOf(query), "city", 38.7, -9.1, .9));
    private volatile IntFunction<Integer> status = n -> 200;
    private Path directory;
    private Path repository;

    @BeforeEach
    void start() throws IOException {
        directory = Files.createTempDirectory("live-harness-test");
        repository = Files.createDirectories(directory.resolve("repo"));
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(Executors.newCachedThreadPool());
        server.createContext("/", exchange -> {
            seen.add(exchange.getRequestMethod() + " " + exchange.getRequestURI().getPath());
            keyHeaders.add(String.valueOf(exchange.getRequestHeaders().getFirst("x-api-key")));
            exchange.getRequestBody().readAllBytes();
            int n = seen.size();
            String body = exchange.getRequestURI().getPath().endsWith("/search")
                    ? geocodingAnswer.apply(n, exchange.getRequestURI().getRawQuery()) : placesAnswer.apply(n);
            reply(exchange, status.apply(n), body);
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

    private static String places(int count, boolean credited) {
        String[] features = new String[count];
        for (int i = 0; i < count; i++) {
            features[i] = feature("Synthetic " + i, 1 + i * 0.001, 1, "id" + i, credited ? CREDIT : null,
                    "tourism.sights");
        }
        return collection(features);
    }

    private Config config(boolean live, Path out) {
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        return new Config(live, KEY, GeoapifyLiveValidation.APPROVAL_VALUE, 3000, out, repository, Duration.ZERO,
                URI.create(base + "/v1/geocode/search"), URI.create(base + "/v2/places"));
    }

    private Config config(boolean live) {
        return config(live, directory.resolve("out"));
    }

    private Outcome run(Config config) throws Exception {
        return GeoapifyLiveValidation.execute(config);
    }

    // --- the plan ---

    @Test
    void thePlanIsEightPublicDestinationsOfFiveCreditsAndNeverMoreThanTheCap() {
        assertThat(GeoapifyLiveValidation.DESTINATIONS).hasSize(8);
        assertThat(GeoapifyLiveValidation.worstCase()).isEqualTo(40).isEqualTo(GeoapifyLiveValidation.MAX_CREDITS);
        assertThat(GeoapifyLiveValidation.plan()).contains("Worst case: 40 credits").contains("no retry")
                .contains("lisbon", "reykjavik", "obidos");
        assertThat(GeoapifyLiveValidation.INTERESTS).hasSize(4);
        assertThat(GeoapifyLiveValidation.APPROVAL_VALUE).isEqualTo("geoapify-40-credits");
    }

    // --- dry run and refusals: nothing is ever sent ---

    @Test
    void aDryRunSendsNothingEvenWithAKeyAndTheApproval() throws Exception {
        Outcome outcome = run(config(false));

        assertThat(outcome.stopReason()).isEqualTo("DRY_RUN");
        assertThat(outcome.requests()).isZero();
        assertThat(seen).isEmpty();
        assertThat(directory.resolve("out")).doesNotExist();
    }

    @Test
    void refusalsSendNothingAndNeverPrintTheKey() throws Exception {
        Path out = directory.resolve("out");
        Path inRepository = repository.resolve("report");
        Path busy = Files.createDirectories(directory.resolve("busy"));
        Files.writeString(busy.resolve("old.txt"), "x");
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        URI geocoding = URI.create(base + "/g");
        URI places = URI.create(base + "/p");
        List<Config> refused = List.of(
                new Config(true, KEY, null, 3000, out, repository, Duration.ZERO, geocoding, places),
                new Config(true, KEY, "yes", 3000, out, repository, Duration.ZERO, geocoding, places),
                new Config(true, null, GeoapifyLiveValidation.APPROVAL_VALUE, 3000, out, repository, Duration.ZERO,
                        geocoding, places),
                new Config(true, "  ", GeoapifyLiveValidation.APPROVAL_VALUE, 3000, out, repository, Duration.ZERO,
                        geocoding, places),
                new Config(true, "your_key_here_replace_me", GeoapifyLiveValidation.APPROVAL_VALUE, 3000, out,
                        repository, Duration.ZERO, geocoding, places),
                new Config(true, KEY, GeoapifyLiveValidation.APPROVAL_VALUE, -1, out, repository, Duration.ZERO,
                        geocoding, places),
                new Config(true, KEY, GeoapifyLiveValidation.APPROVAL_VALUE, 339, out, repository, Duration.ZERO,
                        geocoding, places),
                new Config(true, KEY, GeoapifyLiveValidation.APPROVAL_VALUE, 3000, inRepository, repository,
                        Duration.ZERO, geocoding, places),
                new Config(true, KEY, GeoapifyLiveValidation.APPROVAL_VALUE, 3000, busy, repository, Duration.ZERO,
                        geocoding, places));

        for (Config config : refused) {
            assertThatThrownBy(() -> run(config)).isInstanceOf(IllegalArgumentException.class)
                    .hasMessageNotContaining(KEY);
        }

        assertThat(seen).isEmpty();
        assertThat(inRepository).doesNotExist();
        assertThat(out).doesNotExist();
    }

    @ParameterizedTest
    @ValueSource(ints = {340, 341, 3000})
    void enoughRemainingCreditsAreAccepted(int remaining) throws Exception {
        geocodingAnswer = (n, query) -> results();
        Config config = config(true);

        Outcome outcome = run(new Config(true, KEY, config.approval(), remaining, config.out(), repository,
                Duration.ZERO, config.geocoding(), config.places()));

        assertThat(outcome.requests()).isPositive();
    }

    // --- a run ---

    @Test
    void aFullRunSendsExactlyFortyRequestsAndCountsFortyCredits() throws Exception {
        Outcome outcome = run(config(true));

        assertThat(outcome.stopReason()).isEqualTo("COMPLETED");
        assertThat(outcome.requests()).isEqualTo(40);
        assertThat(outcome.credits()).isEqualTo(40);
        assertThat(seen).hasSize(40);
        assertThat(seen.stream().filter(s -> s.startsWith("GET")).count()).isEqualTo(8);
        assertThat(seen.stream().filter(s -> s.startsWith("POST")).count()).isEqualTo(32);
        // The key goes where the production provider puts it: a header for Places, nothing in the path.
        assertThat(keyHeaders.stream().filter(KEY::equals).count()).isEqualTo(32);
        JsonNode report = JSON.readTree(Files.readString(outcome.report()));
        assertThat(report.get("requests").size()).isEqualTo(40);
        assertThat(report.get("fieldsOfPlacesAnswers").get("withDatasourceAttribution").asInt()).isEqualTo(640);
        assertThat(report.get("openPoint1_attribution").asString()).contains("every feature");
        assertThat(report.get("destinations").get("lisbon").get("resolution").asString()).isEqualTo("Found");
        assertThat(report.get("destinations").get("lisbon").get("landmarks").get("returned").asInt()).isEqualTo(20);
        assertThat(Files.list(outcome.report().getParent().resolve("raw")).count()).isEqualTo(8 + 32);
        assertNoKeyUnder(directory);
        assertThat(Files.readString(outcome.report().getParent().resolve("report.md"))).contains("| lisbon | Found");
    }

    private static String countryOf(String query) {
        return query.replaceAll(".*countrycode%3A(..).*", "$1");
    }

    private static String destinationOf(String query) {
        for (GeoapifyLiveValidation.Destination d : GeoapifyLiveValidation.DESTINATIONS) {
            if (query.contains("text=" + d.city() + "&")) {
                return d.city();
            }
        }
        return "Unknown";
    }

    @Test
    void aDestinationThatDoesNotResolveCostsOnlyItsGeocodingCredit() throws Exception {
        geocodingAnswer = (n, query) -> results();

        Outcome outcome = run(config(true));

        // Every destination returns no city: 8 requests, 8 credits, no Places request at all.
        assertThat(outcome.requests()).isEqualTo(8);
        assertThat(outcome.credits()).isEqualTo(8);
        assertThat(seen).allMatch(s -> s.startsWith("GET"));
        assertThat(outcome.stopReason()).isEqualTo("COMPLETED");
    }

    @Test
    void theRunNeverPassesTheCapWhateverTheServerAnswers() throws Exception {
        placesAnswer = n -> places(0, true);

        Outcome outcome = run(config(true));

        assertThat(outcome.credits()).isLessThanOrEqualTo(40);
        assertThat(seen.size()).isLessThanOrEqualTo(40);
    }

    // --- stop conditions ---

    @ParameterizedTest
    @ValueSource(ints = {401, 403, 429, 500, 503, 400})
    void theFirstFailureStopsTheRunAtOnceWithoutARetry(int failing) throws Exception {
        status = n -> n == 3 ? failing : 200;
        placesAnswer = n -> n == 3 ? "{}" : places(20, true);

        Outcome outcome = run(config(true));

        assertThat(outcome.requests()).isEqualTo(3);
        assertThat(outcome.stopReason()).startsWith("PLACES_FAILED");
        assertThat(seen).hasSize(3);
        assertNoKeyUnder(directory);
    }

    @Test
    void aFailingGeocodingStopsTheRun() throws Exception {
        status = n -> 500;

        Outcome outcome = run(config(true));

        assertThat(outcome.requests()).isEqualTo(1);
        assertThat(outcome.stopReason()).startsWith("GEOCODING_FAILED");
    }

    @Test
    void anAnswerThatIsNotTheDocumentedShapeStopsTheRun() throws Exception {
        placesAnswer = n -> "{\"unexpected\":true}";

        Outcome outcome = run(config(true));

        assertThat(outcome.requests()).isEqualTo(2);
        assertThat(outcome.stopReason()).contains("MALFORMED");
    }

    @Test
    void anAnswerLargerThanAskedStopsTheRunBecauseItCostsMoreThanCounted() throws Exception {
        placesAnswer = n -> places(41, true);

        Outcome outcome = run(config(true));

        assertThat(outcome.stopReason()).isEqualTo("ANSWER_LARGER_THAN_ASKED");
        assertThat(outcome.requests()).isEqualTo(2);
        assertThat(outcome.credits()).isEqualTo(1 + 1 + 2); // what was counted, plus the credits of the extra places
    }

    // --- what is learned and what is kept ---

    @Test
    void whenNoFeatureHasItsOwnAttributionTheReportSaysEveryResultWouldBeRejected() throws Exception {
        placesAnswer = n -> places(20, false);

        Outcome outcome = run(config(true));

        JsonNode report = JSON.readTree(Files.readString(outcome.report()));
        assertThat(report.get("openPoint1_attribution").asString()).contains("NO feature carries").contains("decision");
        assertThat(report.get("fieldsOfPlacesAnswers").get("usableAfterParsing").asInt()).isZero();
        assertThat(report.get("fieldsOfPlacesAnswers").get("withName").asInt()).isPositive();
    }

    @Test
    void anAnswerThatEchoesTheKeyIsRedactedBeforeItIsSaved() throws Exception {
        placesAnswer = n -> collection(feature("Echo " + KEY, 1, 1, "id", CREDIT, "tourism.sights"));

        Outcome outcome = run(config(true));

        assertThat(outcome.report()).exists();
        assertNoKeyUnder(directory);
        try (Stream<Path> raw = Files.list(outcome.report().getParent().resolve("raw"))) {
            assertThat(raw.map(p -> {
                try {
                    return Files.readString(p);
                } catch (IOException e) {
                    throw new IllegalStateException(e);
                }
            }).anyMatch(text -> text.contains("[REDACTED]"))).isTrue();
        }
    }

    @Test
    void theFinalScanDeletesEverythingIfTheKeyIsFoundInAnOutputFile() throws Exception {
        Path out = Files.createDirectories(directory.resolve("scan"));
        Files.writeString(out.resolve("a.txt"), "fine");
        Files.writeString(out.resolve("b.txt"), "leaked " + KEY);

        assertThatThrownBy(() -> GeoapifyLiveValidation.assertNoKeyAnywhere(out, KEY))
                .isInstanceOf(IllegalStateException.class).hasMessageNotContaining(KEY);

        assertThat(out).doesNotExist(); // nothing of the run is left behind
    }

    @Test
    void twoRunsAgainstTheSameAnswersGiveTheSameRequestsAndCounts() throws Exception {
        Outcome first = run(config(true, directory.resolve("one")));
        Outcome second = run(config(true, directory.resolve("two")));

        JsonNode a = JSON.readTree(Files.readString(first.report()));
        JsonNode b = JSON.readTree(Files.readString(second.report()));
        assertThat(a.get("requests")).isEqualTo(b.get("requests"));
        assertThat(a.get("fieldsOfPlacesAnswers")).isEqualTo(b.get("fieldsOfPlacesAnswers"));
        assertThat(a.get("destinations")).isEqualTo(b.get("destinations"));
    }

    @Test
    void theHarnessIsAProgramNotATestAndHasNoEndpoint() {
        for (var method : GeoapifyLiveValidation.class.getDeclaredMethods()) {
            assertThat(method.getAnnotations()).as(method.getName()).noneMatch(a -> a.annotationType().getSimpleName()
                    .matches("Test|ParameterizedTest|RequestMapping|GetMapping|PostMapping"));
        }
        assertThat(GeoapifyLiveValidation.class.getAnnotations()).isEmpty();
        assertThat(new ArrayList<>(List.of(GeoapifyLiveValidation.class.getSimpleName()))).doesNotContain("Controller");
    }

    private static void assertNoKeyUnder(Path root) throws IOException {
        try (Stream<Path> files = Files.walk(root).filter(Files::isRegularFile)) {
            for (Path file : files.toList()) {
                assertThat(Files.readString(file)).as(file.getFileName().toString()).doesNotContain(KEY);
            }
        }
    }
}
