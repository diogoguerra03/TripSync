package com.tripsync.places;

import static com.tripsync.places.PlaceSearchTestSupport.FAKE_KEY;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.tripsync.places.PlaceProviderException.Category;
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
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** The HTTP exchange with the provider, against an in-process server on 127.0.0.1. */
class GeoapifyPlaceProviderTest {

    @FunctionalInterface
    private interface Handler {
        void handle(HttpExchange exchange) throws Exception;
    }

    private HttpServer server;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final List<URI> requests = new CopyOnWriteArrayList<>();
    private final List<String> headers = new CopyOnWriteArrayList<>();
    private volatile Handler handler = reply(200, "application/json", "{\"results\":[]}");

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(executor);
        server.createContext("/", exchange -> {
            requests.add(exchange.getRequestURI());
            headers.add(String.join(",", exchange.getRequestHeaders().keySet()).toLowerCase());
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

    private GeoapifyPlaceProvider provider(Duration timeout, int maxBytes) {
        PlaceSearchProperties properties = new PlaceSearchProperties(FAKE_KEY, null, timeout, maxBytes, null, null,
                null, null, null);
        return new GeoapifyPlaceProvider(properties,
                URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1/geocode/autocomplete"));
    }

    private GeoapifyPlaceProvider provider() {
        return provider(Duration.ofSeconds(5), 64 * 1024);
    }

    private static Map<String, String> parameters(URI uri) {
        Map<String, String> parameters = new LinkedHashMap<>();
        for (String pair : uri.getRawQuery().split("&")) {
            String[] parts = pair.split("=", 2);
            assertThat(parameters.put(parts[0], URLDecoder.decode(parts[1], StandardCharsets.UTF_8))).isNull();
        }
        return parameters;
    }

    /** The failure, which must carry nothing that could hold the key or the query. */
    private Category failure(GeoapifyPlaceProvider provider) {
        PlaceProviderException e = catchThrowableOfType(PlaceProviderException.class,
                () -> provider.search("secret query", "en", "pt"));
        assertThat(e).isNotNull();
        StringWriter printed = new StringWriter();
        e.printStackTrace(new PrintWriter(printed));
        assertThat(printed.toString()).doesNotContain(FAKE_KEY, "apiKey", "secret", "127.0.0.1");
        assertThat(e.getCause()).isNull();
        return e.category();
    }

    @Test
    void productionCallsTheOneFixedHttpsAddress() {
        assertThat(GeoapifyPlaceProvider.ENDPOINT)
                .isEqualTo(URI.create("https://api.geoapify.com/v1/geocode/autocomplete"));
    }

    @Test
    void exactlyTheNeededParametersAreSentEncodedAndNothingElse() {
        handler = reply(200, "application/json;charset=utf-8",
                new String(PlaceSearchTestSupport.fixture(), StandardCharsets.UTF_8));
        String query = "Café & Co?apiKey=x#1 伏見";

        assertThat(provider().search(query, "pt", "es")).hasSize(2);

        assertThat(requests).hasSize(1);
        assertThat(requests.get(0).getPath()).isEqualTo("/v1/geocode/autocomplete");
        assertThat(parameters(requests.get(0))).containsExactly(Map.entry("text", query), Map.entry("limit", "5"),
                Map.entry("lang", "pt"), Map.entry("format", "json"), Map.entry("bias", "countrycode:es"),
                Map.entry("apiKey", FAKE_KEY));
        assertThat(headers.get(0)).doesNotContain("authorization", "cookie");
    }

    @Test
    void thereIsNoCountryFilterAndNoBiasWithoutACountry() {
        provider().search("Louvre", "en", null);

        assertThat(parameters(requests.get(0))).containsOnlyKeys("text", "limit", "lang", "format", "apiKey");
    }

    @ParameterizedTest
    @CsvSource({"400,REQUEST_REJECTED", "404,REQUEST_REJECTED", "401,KEY_REJECTED", "403,KEY_REJECTED",
        "429,RATE_LIMITED", "500,SERVER_ERROR", "503,SERVER_ERROR", "204,REQUEST_REJECTED"})
    void anErrorStatusIsACategoryWithoutRetry(int status, Category category) {
        handler = reply(status, "application/json", status == 204 ? "" : "{\"message\":\"secret provider text\"}");

        assertThat(failure(provider())).isEqualTo(category);
        assertThat(requests).hasSize(1);
    }

    @ParameterizedTest
    @CsvSource({"301", "302", "307", "308"})
    void aRedirectIsNeverFollowed(int status) {
        handler = exchange -> {
            exchange.getResponseHeaders().add("Location", "/elsewhere");
            exchange.sendResponseHeaders(status, -1);
            exchange.close();
        };

        assertThat(failure(provider())).isEqualTo(Category.REDIRECT);
        assertThat(requests).hasSize(1);
    }

    @Test
    void aBodyThatIsNotJsonOrNotResultsIsMalformed() {
        handler = reply(200, "text/html", "{\"results\":[]}");
        assertThat(failure(provider())).isEqualTo(Category.MALFORMED);
        handler = reply(200, "application/json", "<html>");
        assertThat(failure(provider())).isEqualTo(Category.MALFORMED);
        handler = reply(200, "application/json", "{\"results\":1}");
        assertThat(failure(provider())).isEqualTo(Category.MALFORMED);
    }

    @Test
    void anOversizedOrEndlessBodyIsCutOff() {
        handler = reply(200, "application/json", "{\"results\":[]}" + " ".repeat(2000));
        assertThat(failure(provider(Duration.ofSeconds(5), 1024))).isEqualTo(Category.OVERSIZED);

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
        assertThat(failure(provider(Duration.ofSeconds(5), 1024))).isEqualTo(Category.OVERSIZED);
    }

    @Test
    void theDeadlineCoversAnAnswerThatNeverStarts() {
        handler = exchange -> Thread.sleep(5_000);

        long started = System.nanoTime();
        assertThat(failure(provider(Duration.ofMillis(300), 1024))).isEqualTo(Category.TIMEOUT);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(3));
    }

    @Test
    void theDeadlineCoversABodyThatArrivesTooSlowlyAfterPromptHeaders() {
        handler = exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 0);
            try (OutputStream out = exchange.getResponseBody()) {
                for (int i = 0; i < 50; i++) {
                    out.write(' ');
                    out.flush();
                    Thread.sleep(100);
                }
            }
        };

        long started = System.nanoTime();
        assertThat(failure(provider(Duration.ofMillis(400), 1024))).isEqualTo(Category.TIMEOUT);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(3));
    }

    @Test
    void aBodyOfExactlyTheLimitIsAccepted() {
        String body = "{\"results\":[]}";
        handler = reply(200, "application/json", body + " ".repeat(1024 - body.length()));

        assertThat(provider(Duration.ofSeconds(5), 1024).search("abc", "en", null)).isEmpty();
    }

    @Test
    void aRequestThatCannotEvenBeBuiltCarriesNoUrl() {
        PlaceSearchProperties properties = PlaceSearchTestSupport.properties();

        assertThat(failure(new GeoapifyPlaceProvider(properties, URI.create("ftp://127.0.0.1/x"))))
                .isEqualTo(Category.CLIENT_SETUP);
    }

    @Test
    void anInterruptedWaitStopsAndKeepsTheInterruptFlag() {
        handler = exchange -> Thread.sleep(5_000);
        GeoapifyPlaceProvider provider = provider();

        Thread.currentThread().interrupt();
        try {
            assertThat(failure(provider)).isEqualTo(Category.INTERRUPTED);
            assertThat(Thread.currentThread().isInterrupted()).isTrue();
        } finally {
            Thread.interrupted();
        }
    }

    @Test
    void theDeadlineAlsoClosesTheConnection() throws Exception {
        CountDownLatch disconnected = new CountDownLatch(1);
        handler = exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 0);
            try (OutputStream out = exchange.getResponseBody()) {
                byte[] chunk = " ".repeat(64).getBytes(StandardCharsets.UTF_8);
                for (int i = 0; i < 200; i++) {
                    out.write(chunk);
                    out.flush();
                    Thread.sleep(50);
                }
            } catch (IOException closedByTheClient) {
                disconnected.countDown();
            }
        };

        assertThat(failure(provider(Duration.ofMillis(300), 64 * 1024))).isEqualTo(Category.TIMEOUT);

        assertThat(disconnected.await(5, TimeUnit.SECONDS)).isTrue();
    }

    /** The HTTP client would otherwise send a GET again by itself: a second request, and credit, nobody counted. */
    @Test
    void aConnectionClosedBeforeAnyAnswerIsNotSentAgain() {
        handler = HttpExchange::close;

        assertThat(failure(provider())).isEqualTo(Category.NETWORK);

        assertThat(requests).hasSize(1);
    }

    @Test
    void anUnreachableProviderIsANetworkFailure() {
        GeoapifyPlaceProvider provider = provider();
        server.stop(0);

        assertThat(failure(provider)).isIn(Category.NETWORK, Category.TIMEOUT);
    }

    @Test
    void aConnectionDroppedMidwayIsANetworkFailure() {
        handler = exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 500);
            exchange.getResponseBody().write('{');
            exchange.getResponseBody().flush();
            exchange.close();
        };

        assertThat(failure(provider())).isEqualTo(Category.NETWORK);
    }
}
