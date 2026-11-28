package com.tripsync.cover;

import static com.tripsync.cover.CoverTestSupport.FAKE_KEY;
import static com.tripsync.cover.CoverTestSupport.photoJson;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.tripsync.cover.CoverProviderException.Category;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** The HTTP exchange with the provider, against an in-process server on 127.0.0.1. */
class UnsplashCoverProviderTest {

    @FunctionalInterface
    private interface Handler {
        void handle(HttpExchange exchange) throws Exception;
    }

    private HttpServer server;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final List<URI> requests = new CopyOnWriteArrayList<>();
    private final List<String> sent = new CopyOnWriteArrayList<>();
    private final List<Integer> remaining = new ArrayList<>();
    private volatile Handler handler = reply(200, "{\"results\":[],\"total_pages\":0}");

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(executor);
        server.createContext("/", exchange -> {
            requests.add(exchange.getRequestURI());
            sent.add(exchange.getRequestMethod() + " " + exchange.getRequestHeaders().getFirst("Authorization") + " "
                    + exchange.getRequestHeaders().getFirst("Accept-Version"));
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

    private static Handler reply(int status, String body, String... headers) {
        return exchange -> {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json; charset=utf-8");
            for (int i = 0; i < headers.length; i += 2) {
                exchange.getResponseHeaders().set(headers[i], headers[i + 1]);
            }
            exchange.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        };
    }

    private UnsplashCoverProvider provider(Duration timeout, int maxBytes) {
        UnsplashProperties properties =
                new UnsplashProperties(FAKE_KEY, null, timeout, maxBytes, null, null, null, null, null);
        return new UnsplashCoverProvider(properties, remaining::add,
                URI.create("http://127.0.0.1:" + server.getAddress().getPort()));
    }

    private UnsplashCoverProvider provider() {
        return provider(Duration.ofSeconds(5), 512 * 1024);
    }

    private static Category failure(Runnable call) {
        return catchThrowableOfType(CoverProviderException.class, call::run).category();
    }

    @Test
    void theRealProviderIsTheFixedHttpsAddress() {
        assertThat(UnsplashCoverProvider.ENDPOINT).isEqualTo(URI.create("https://api.unsplash.com"));
    }

    @Test
    void aSearchAsksForLandscapeHighSafetyPagesOfTwelveWithTheKeyInTheHeaderOnly() {
        handler = reply(200, "{\"results\":[],\"total_pages\":3}", "X-Ratelimit-Remaining", "47");

        assertThat(provider().search("São Paulo & x=1#", 2).totalPages()).isEqualTo(3);

        URI uri = requests.get(0);
        assertThat(uri.getRawPath()).isEqualTo("/search/photos");
        assertThat(uri.getRawQuery()).isEqualTo("query=S%C3%A3o+Paulo+%26+x%3D1%23&page=2&per_page=12"
                + "&orientation=landscape&content_filter=high");
        assertThat(uri.toString()).doesNotContain(FAKE_KEY);
        assertThat(sent).containsExactly("GET Client-ID " + FAKE_KEY + " v1");
        assertThat(remaining).containsExactly(47);
    }

    @Test
    void aPhotoIsResolvedByIdAndItsTrackingGoesToTheSameFixedAddressWithItsQuery() {
        handler = reply(200, photoJson("abc"));
        UnsplashCoverProvider provider = provider();
        CoverProvider.SelectedPhoto photo = provider.photo("abc");
        handler = reply(200, "{\"url\":\"https://images.unsplash.com/x\"}");

        provider.trackDownload(photo.download());

        // The address the provider returned names api.unsplash.com; only its path and query are used.
        assertThat(requests).extracting(URI::toString)
                .containsExactly("/photos/abc", "/photos/abc/download?ixid=abc123");
        assertThat(sent).allMatch(s -> s.equals("GET Client-ID " + FAKE_KEY + " v1"));
    }

    @ParameterizedTest
    @CsvSource({"abc/../x", "a?b=1", "''", "a b", "%2e%2e"})
    void anIdThatIsNotAnIdNeverBecomesAPath(String id) {
        assertThat(failure(() -> provider().photo(id))).isEqualTo(Category.CLIENT_SETUP);
        assertThat(requests).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({
        "400, , REQUEST_REJECTED", "401, , KEY_REJECTED", "403, , KEY_REJECTED", "403, 3, KEY_REJECTED",
        "403, 0, RATE_LIMITED", "429, , RATE_LIMITED", "404, , NOT_FOUND", "500, , SERVER_ERROR",
        "503, , SERVER_ERROR", "204, , REQUEST_REJECTED"})
    void anAnswerThatIsNotASuccessIsACategoryAskedOnce(int status, String left, Category expected) {
        handler = reply(status, status == 204 ? "" : "{\"errors\":[\"" + FAKE_KEY + "\"]}",
                left == null ? new String[0] : new String[] {"X-Ratelimit-Remaining", left});

        CoverProviderException e = catchThrowableOfType(CoverProviderException.class,
                () -> provider().search("Lisbon", 1));

        assertThat(e.category()).isEqualTo(expected);
        assertThat(e.getMessage()).isEqualTo(expected.name());
        assertThat(e.getCause()).isNull();
        assertThat(requests).hasSize(1);
        // A refusal's figure is passed on too.
        assertThat(remaining).isEqualTo(left == null ? List.of() : List.of(Integer.parseInt(left)));
    }

    @Test
    void aRedirectIsNotFollowedSoTheKeyGoesNowhereElse() {
        handler = reply(302, "", "Location",
                "http://127.0.0.1:" + server.getAddress().getPort() + "/elsewhere");

        assertThat(failure(() -> provider().photo("abc"))).isEqualTo(Category.REDIRECT);
        assertThat(requests).hasSize(1);
    }

    @Test
    void aTrackingFailureIsReported() {
        handler = reply(500, "{}");

        assertThat(failure(() -> provider().trackDownload(CoverTestSupport.selected("abc").download())))
                .isEqualTo(Category.SERVER_ERROR);
        assertThat(requests).hasSize(1);
    }

    @Test
    void anOversizedBodyIsCutOff() {
        handler = reply(200, "{\"results\":[],\"total_pages\":0,\"x\":\"" + "y".repeat(5000) + "\"}");

        assertThat(failure(() -> provider(Duration.ofSeconds(5), 1024).search("Lisbon", 1)))
                .isEqualTo(Category.OVERSIZED);
    }

    @Test
    @Timeout(10)
    void anEndlessBodyIsStoppedAtTheLimitWithoutWaitingForItsEnd() {
        handler = exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody().write(new byte[4096]);
            exchange.getResponseBody().flush();
            Thread.sleep(6000);
        };

        assertThat(failure(() -> provider(Duration.ofSeconds(4), 1024).search("Lisbon", 1)))
                .isEqualTo(Category.OVERSIZED);
    }

    @Test
    void anAnswerThatIsNotJsonIsMalformed() {
        handler = exchange -> {
            byte[] bytes = "<html>".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "text/html");
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        };

        assertThat(failure(() -> provider().search("Lisbon", 1))).isEqualTo(Category.MALFORMED);
    }

    @Test
    void oneDeadlineCoversASilentServer() {
        handler = exchange -> Thread.sleep(3000);
        long start = System.nanoTime();

        assertThat(failure(() -> provider(Duration.ofMillis(300), 1024).search("Lisbon", 1)))
                .isEqualTo(Category.TIMEOUT);
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofMillis(2500));
        assertThat(requests).hasSize(1);
    }

    @Test
    @Timeout(10)
    void oneDeadlineCoversABodyThatNeverEnds() {
        handler = exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody().write('{');
            exchange.getResponseBody().flush();
            Thread.sleep(8000);
        };
        long start = System.nanoTime();

        assertThat(failure(() -> provider(Duration.ofMillis(300), 1024).search("Lisbon", 1)))
                .isEqualTo(Category.TIMEOUT);
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofMillis(2500));
    }

    @Test
    void aConnectionClosedWithoutAnswerIsNotTriedAgain() {
        handler = HttpExchange::close;

        assertThat(failure(() -> provider().trackDownload(CoverTestSupport.selected("abc").download())))
                .isEqualTo(Category.NETWORK);
        assertThat(requests).hasSize(1);
    }
}
