package com.tripsync.places;

import static com.tripsync.places.CandidateTestSupport.CREDIT;
import static com.tripsync.places.CandidateTestSupport.FAKE_KEY;
import static com.tripsync.places.CandidateTestSupport.city;
import static com.tripsync.places.CandidateTestSupport.collection;
import static com.tripsync.places.CandidateTestSupport.feature;
import static com.tripsync.places.CandidateTestSupport.results;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.tripsync.places.CandidateProviderException.Category;
import java.io.IOException;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The HTTP exchanges of candidate retrieval, against an in-process server on 127.0.0.1: no real provider. */
class GeoapifyCandidateProviderTest {

    @FunctionalInterface
    private interface Handler {
        void handle(HttpExchange exchange) throws Exception;
    }

    private record Seen(String method, URI uri, Map<String, String> headers, String body) {
    }

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private HttpServer server;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final List<Seen> requests = new CopyOnWriteArrayList<>();
    private volatile Handler handler = reply(200, "application/json", results());

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(executor);
        server.createContext("/", exchange -> {
            Map<String, String> headers = new LinkedHashMap<>();
            exchange.getRequestHeaders().forEach((name, values) -> headers.put(name.toLowerCase(), values.get(0)));
            requests.add(new Seen(exchange.getRequestMethod(), exchange.getRequestURI(), headers,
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

    private GeoapifyCandidateProvider provider(Duration timeout, int maxBytes) {
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        return new GeoapifyCandidateProvider(CandidateTestSupport.properties(timeout, maxBytes),
                URI.create(base + "/v1/geocode/search"), URI.create(base + "/v2/places"));
    }

    private GeoapifyCandidateProvider provider() {
        return provider(Duration.ofSeconds(5), 256 * 1024);
    }

    private static Map<String, String> parameters(URI uri) {
        Map<String, String> parameters = new LinkedHashMap<>();
        for (String pair : uri.getRawQuery().split("&")) {
            String[] parts = pair.split("=", 2);
            assertThat(parameters.put(parts[0], URLDecoder.decode(parts[1], StandardCharsets.UTF_8))).isNull();
        }
        return parameters;
    }

    private static final Duration LONG = Duration.ofSeconds(5);

    /** The failure, which must carry nothing that could hold the key, the address or what was sent. */
    private Category failure(Runnable call) {
        CandidateProviderException e = catchThrowableOfType(CandidateProviderException.class, call::run);
        assertThat(e).isNotNull();
        StringWriter printed = new StringWriter();
        e.printStackTrace(new PrintWriter(printed));
        assertThat(printed.toString()).doesNotContain(FAKE_KEY, "apiKey", "Secret City", "127.0.0.1");
        assertThat(e.getCause()).isNull();
        return e.category();
    }

    private Category destinationFailure(GeoapifyCandidateProvider provider) {
        return failure(() -> provider.findDestination("Secret City", "pt", LONG));
    }

    private Category placesFailure(GeoapifyCandidateProvider provider) {
        return failure(() -> provider.findPlaces(List.of("tourism.sights"), 38.7, -9.1, 8000, 20, LONG));
    }

    @Test
    void productionCallsTheTwoFixedHttpsAddresses() {
        assertThat(GeoapifyCandidateProvider.GEOCODING).isEqualTo(URI.create("https://api.geoapify.com/v1/geocode/search"));
        assertThat(GeoapifyCandidateProvider.PLACES).isEqualTo(URI.create("https://api.geoapify.com/v2/places"));
    }

    // --- destination ---

    @Test
    void theDestinationSearchSendsTheCityTheCountryFilterAndTheKeyAndNothingElse() {
        handler = reply(200, "application/json;charset=utf-8", results(city("São Paulo", "BR", "city", -23.55, -46.63, .9)));

        assertThat(provider().findDestination("São Paulo & Co?apiKey=x#1", "BR", LONG)).hasSize(1);

        assertThat(requests).hasSize(1);
        Seen seen = requests.get(0);
        assertThat(seen.method()).isEqualTo("GET");
        assertThat(seen.uri().getPath()).isEqualTo("/v1/geocode/search");
        assertThat(parameters(seen.uri())).containsExactly(Map.entry("text", "São Paulo & Co?apiKey=x#1"),
                Map.entry("type", "city"), Map.entry("filter", "countrycode:br"), Map.entry("limit", "5"),
                Map.entry("lang", "en"), Map.entry("format", "json"), Map.entry("apiKey", FAKE_KEY));
        assertThat(seen.headers()).doesNotContainKeys("authorization", "cookie", "x-api-key");
        assertThat(seen.body()).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"400,REQUEST_REJECTED", "404,REQUEST_REJECTED", "401,KEY_REJECTED", "403,KEY_REJECTED",
        "429,RATE_LIMITED", "500,SERVER_ERROR", "503,SERVER_ERROR", "204,REQUEST_REJECTED"})
    void anErrorStatusIsACategoryWithoutRetry(int status, Category category) {
        handler = reply(status, "application/json", status == 204 ? "" : "{\"message\":\"secret provider text\"}");

        assertThat(destinationFailure(provider())).isEqualTo(category);
        assertThat(placesFailure(provider())).isEqualTo(category);
        assertThat(requests).hasSize(2); // one each, never retried
    }

    @ParameterizedTest
    @CsvSource({"301", "302", "307", "308"})
    void aRedirectIsNeverFollowed(int status) {
        handler = exchange -> {
            exchange.getResponseHeaders().add("Location", "/elsewhere");
            exchange.sendResponseHeaders(status, -1);
            exchange.close();
        };

        assertThat(destinationFailure(provider())).isEqualTo(Category.REDIRECT);
        assertThat(placesFailure(provider())).isEqualTo(Category.REDIRECT);
        assertThat(requests).hasSize(2);
    }

    @Test
    void aBodyThatIsNotTheDocumentedShapeIsMalformed() {
        handler = reply(200, "text/html", results());
        assertThat(destinationFailure(provider())).isEqualTo(Category.MALFORMED);
        handler = reply(200, "application/json", "<html>");
        assertThat(destinationFailure(provider())).isEqualTo(Category.MALFORMED);
        handler = reply(200, "application/json", "{\"features\":[]}"); // the wrong answer for a geocoding search
        assertThat(destinationFailure(provider())).isEqualTo(Category.MALFORMED);
        handler = reply(200, "application/json", results()); // the wrong answer for Places
        assertThat(placesFailure(provider())).isEqualTo(Category.MALFORMED);
        handler = reply(200, "application/geo+json", collection());
        assertThat(provider().findPlaces(List.of("tourism.sights"), 1, 1, 1000, 20, LONG).places()).isEmpty();
    }

    @Test
    void anOversizedOrEndlessBodyIsCutOff() {
        handler = reply(200, "application/json", results() + " ".repeat(2000));
        assertThat(destinationFailure(provider(Duration.ofSeconds(5), 1024))).isEqualTo(Category.OVERSIZED);
        assertThat(placesFailure(provider(Duration.ofSeconds(5), 1024))).isEqualTo(Category.OVERSIZED);

        handler = exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 0); // chunked, never ending
            byte[] chunk = " ".repeat(4096).getBytes(StandardCharsets.UTF_8);
            try (OutputStream out = exchange.getResponseBody()) {
                while (true) {
                    out.write(chunk);
                }
            }
        };
        assertThat(placesFailure(provider(Duration.ofSeconds(5), 1024))).isEqualTo(Category.OVERSIZED);
    }

    @Test
    void theDeadlineCoversAnAnswerThatNeverStartsAndTheCallersTimeIsRespected() {
        handler = exchange -> Thread.sleep(5_000);

        long started = System.nanoTime();
        assertThat(failure(() -> provider().findPlaces(List.of("tourism.sights"), 1, 1, 1000, 20,
                Duration.ofMillis(300)))).isEqualTo(Category.TIMEOUT);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(3));
    }

    @Test
    void noTimeLeftIsATimeoutWithoutAnyRequest() {
        assertThat(failure(() -> provider().findDestination("X", "pt", Duration.ZERO))).isEqualTo(Category.TIMEOUT);
        assertThat(failure(() -> provider().findDestination("X", "pt", Duration.ofMillis(-5))))
                .isEqualTo(Category.TIMEOUT);
        assertThat(requests).isEmpty();
    }

    @Test
    void theConfiguredTimeoutCapsALongerOneFromTheCaller() {
        handler = exchange -> Thread.sleep(5_000);

        long started = System.nanoTime();
        assertThat(failure(() -> provider(Duration.ofMillis(300), 1024).findDestination("X", "pt",
                Duration.ofMinutes(5)))).isEqualTo(Category.TIMEOUT);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(3));
    }

    @Test
    void aConnectionThatIsRefusedIsANetworkFailureWithoutTheAddress() {
        int port = server.getAddress().getPort();
        server.stop(0);
        GeoapifyCandidateProvider provider = new GeoapifyCandidateProvider(CandidateTestSupport.properties(),
                URI.create("http://127.0.0.1:" + port + "/g"), URI.create("http://127.0.0.1:" + port + "/p"));

        assertThat(failure(() -> provider.findPlaces(List.of("tourism.sights"), 1, 1, 1000, 20, LONG)))
                .isIn(Category.NETWORK, Category.TIMEOUT);
    }

    // --- places ---

    @Test
    void thePlacesRequestIsAPostWithTheKeyInAHeaderAndNoParametersInTheUrl() throws Exception {
        handler = reply(200, "application/json", collection(
                feature("Castelo Sintético", 38.71, -9.13, "pid", CREDIT, "tourism.sights")));

        CandidateProvider.PlacesAnswer answer = provider().findPlaces(List.of("tourism.sights", "heritage.unesco"),
                38.7223, -9.1393, 8000, 40, LONG);

        assertThat(answer.returned()).isEqualTo(1);
        assertThat(requests).hasSize(1);
        Seen seen = requests.get(0);
        assertThat(seen.method()).isEqualTo("POST");
        assertThat(seen.uri().getPath()).isEqualTo("/v2/places");
        assertThat(seen.uri().getRawQuery()).as("no key and nothing else in the URL").isNull();
        assertThat(seen.headers()).containsEntry("x-api-key", FAKE_KEY).containsEntry("content-type", "application/json");
        assertThat(seen.headers()).doesNotContainKeys("authorization", "cookie");
        JsonNode body = JSON.readTree(seen.body());
        assertThat(body.propertyNames()).containsExactlyInAnyOrder("categories", "filter", "bias", "limit", "lang");
        assertThat(body.get("categories").toString()).isEqualTo("[\"tourism.sights\",\"heritage.unesco\"]");
        assertThat(body.get("filter").toString())
                .isEqualTo("{\"type\":\"circle\",\"lon\":-9.1393,\"lat\":38.7223,\"radius\":8000}");
        assertThat(body.get("bias").toString()).isEqualTo("{\"type\":\"proximity\",\"lon\":-9.1393,\"lat\":38.7223}");
        assertThat(body.get("limit").asInt()).isEqualTo(40);
        assertThat(body.get("lang").asString()).isEqualTo("en");
        assertThat(seen.body()).doesNotContain(FAKE_KEY);
    }

    @ParameterizedTest
    @CsvSource({"0,1000", "501,1000", "20,0", "-1,1000"})
    void aRequestOutsideTheDocumentedLimitsIsNeverSent(int limit, int radius) {
        assertThat(failure(() -> provider().findPlaces(List.of("tourism.sights"), 1, 1, radius, limit, LONG)))
                .isEqualTo(Category.CLIENT_SETUP);
        assertThat(failure(() -> provider().findPlaces(List.of(), 1, 1, 1000, 20, LONG)))
                .isEqualTo(Category.CLIENT_SETUP);
        assertThat(requests).isEmpty();
    }

    @Test
    void nothingAboutTheUserOrTheTripLeavesInAPlacesRequest() {
        handler = reply(200, "application/json", collection());
        provider().findPlaces(List.of("catering.cafe"), 1.5, 2.5, 1000, 20, LONG);

        Seen seen = requests.get(0);
        assertThat(seen.headers().keySet()).allMatch(name -> List.of("accept", "content-type", "x-api-key", "host",
                "content-length", "user-agent", "connection", "upgrade", "http2-settings").contains(name));
        assertThat(seen.body()).doesNotContain("trip", "user", "name");
    }

    @Test
    void theNotConfiguredProviderSendsNothingAndSaysSo() {
        CandidateProvider provider = new NotConfiguredCandidateProvider();

        assertThat(provider.available()).isFalse();
        for (Runnable call : List.<Runnable>of(() -> provider.findDestination("X", "pt", LONG),
                () -> provider.findPlaces(List.of("a"), 1, 1, 1, 1, LONG))) {
            CandidateProviderException e = catchThrowableOfType(CandidateProviderException.class, call::run);
            assertThat(e.category()).isEqualTo(Category.NOT_CONFIGURED);
            assertThat(e.mayHaveBeenCharged()).isFalse();
        }
        assertThat(requests).isEmpty();
    }

    @Test
    void onlyAFailureThatSentNothingIsNotChargeable() {
        for (Category category : Category.values()) {
            boolean unsent = category == Category.NOT_CONFIGURED || category == Category.CLIENT_SETUP;
            assertThat(new CandidateProviderException(category).mayHaveBeenCharged()).as(category.name())
                    .isEqualTo(!unsent);
        }
    }
}
