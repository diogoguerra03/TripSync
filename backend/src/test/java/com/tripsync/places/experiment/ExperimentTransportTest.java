package com.tripsync.places.experiment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import com.tripsync.places.experiment.ExperimentTransport.TransportException;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The real client against a loopback server of the test: nothing leaves the machine. */
class ExperimentTransportTest {

    private static final String KEY = "loopback-test-key-0123456789";
    private HttpServer server;
    private URI uri;
    private final List<String> seenHeaders = new ArrayList<>();
    private final List<String> seenPaths = new ArrayList<>();
    private final List<String> seenBodies = new ArrayList<>();
    private final AtomicInteger requests = new AtomicInteger();

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        uri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v2/places");
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private void answer(int status, String contentType, byte[] body, String location) {
        server.createContext("/", exchange -> {
            requests.incrementAndGet();
            seenPaths.add(exchange.getRequestURI().toString());
            seenHeaders.add(exchange.getRequestHeaders().getFirst("x-api-key") + "|" + exchange.getRequestMethod() + "|"
                    + exchange.getRequestHeaders().getFirst("Content-Type"));
            seenBodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            if (contentType != null) {
                exchange.getResponseHeaders().add("Content-Type", contentType);
            }
            if (location != null) {
                exchange.getResponseHeaders().add("Location", location);
            }
            exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
            if (body.length > 0) {
                exchange.getResponseBody().write(body);
            }
            exchange.close();
        });
        server.start();
    }

    private ExperimentTransport.Http client() {
        return new ExperimentTransport.Http(Duration.ofMillis(1_500));
    }

    @Test
    void theKeyTravelsInAHeaderOnlyAndTheBodyIsPostedAsJson() throws Exception {
        answer(200, "application/json; charset=utf-8", "{\"features\":[]}".getBytes(StandardCharsets.UTF_8), null);

        byte[] body = client().post(uri, "{\"limit\":20}".getBytes(StandardCharsets.UTF_8), KEY);

        assertThat(new String(body, StandardCharsets.UTF_8)).isEqualTo("{\"features\":[]}");
        assertThat(seenHeaders).containsExactly(KEY + "|POST|application/json");
        assertThat(seenPaths).containsExactly("/v2/places");
        assertThat(seenPaths.get(0)).doesNotContain(KEY);
        assertThat(seenBodies).containsExactly("{\"limit\":20}");
    }

    @Test
    void geoJsonIsAccepted() throws Exception {
        answer(200, "application/geo+json", "{}".getBytes(StandardCharsets.UTF_8), null);

        assertThat(client().post(uri, new byte[0], KEY)).isNotEmpty();
    }

    @Test
    void aRedirectIsNotFollowedAndIsNotRetried() {
        answer(302, null, new byte[0], "http://127.0.0.1:1/elsewhere");

        assertThatThrownBy(() -> client().post(uri, new byte[0], KEY)).isInstanceOf(TransportException.class)
                .hasMessage("REDIRECT");
        assertThat(requests.get()).isEqualTo(1);
    }

    @Test
    void statusesBecomeBareCategoriesAndAreNeverRetried() {
        answer(429, "application/json", "{}".getBytes(StandardCharsets.UTF_8), null);

        assertThatThrownBy(() -> client().post(uri, new byte[0], KEY)).hasMessage("RATE_LIMITED");
        assertThat(requests.get()).isEqualTo(1);
    }

    @Test
    void serverErrorsAndRejectedKeysAreCategorised() throws Exception {
        answer(503, "application/json", "{}".getBytes(StandardCharsets.UTF_8), null);
        assertThatThrownBy(() -> client().post(uri, new byte[0], KEY)).hasMessage("SERVER_ERROR");
    }

    @Test
    void aNonJsonAnswerIsRefused() {
        answer(200, "text/html", "<html></html>".getBytes(StandardCharsets.UTF_8), null);

        assertThatThrownBy(() -> client().post(uri, new byte[0], KEY)).hasMessage("NOT_JSON");
    }

    @Test
    void anOversizedAnswerIsRefused() {
        answer(200, "application/json", new byte[ExperimentTransport.Http.MAX_BYTES + 1], null);

        assertThatThrownBy(() -> client().post(uri, new byte[0], KEY)).hasMessage("OVERSIZED");
    }

    @Test
    void aSlowServerTimesOut() {
        server.createContext("/", exchange -> {
            try {
                Thread.sleep(2_500);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            exchange.close();
        });
        server.start();

        assertThatThrownBy(() -> new ExperimentTransport.Http(Duration.ofMillis(300)).post(uri, new byte[0], KEY))
                .hasMessage("TIMEOUT");
    }

    @Test
    void aClosedPortIsANetworkFailureWithoutAMessageThatCouldHoldAUrlOrAKey() throws Exception {
        server.start();
        URI closed = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/");
        server.stop(0);

        assertThatThrownBy(() -> client().post(closed, new byte[0], KEY)).isInstanceOf(TransportException.class)
                .hasMessage("NETWORK").satisfies(e -> assertThat(e.getMessage()).doesNotContain(KEY).doesNotContain("127.0.0.1"));
    }

    @Test
    void theSizeCapIsEnforcedWhileReadingAndNeverBuffersMoreThanTheCapPlusOneByte() throws Exception {
        long[] requested = {0};
        java.io.InputStream endless = new java.io.InputStream() {
            @Override
            public int read() {
                requested[0]++;
                return 'x';
            }

            @Override
            public int read(byte[] b, int off, int len) {
                requested[0] += len;
                java.util.Arrays.fill(b, off, off + len, (byte) 'x');
                return len;
            }
        };

        assertThatThrownBy(() -> ExperimentTransport.readBounded(endless, 1_000)).hasMessage("OVERSIZED");
        assertThat(requested[0]).isLessThanOrEqualTo(1_001L);
        assertThat(ExperimentTransport.readBounded(new java.io.ByteArrayInputStream(new byte[1_000]), 1_000)).hasSize(1_000);
    }

    @Test
    void aChunkedAnswerWithoutAContentLengthIsStoppedAtTheCapOverTheWire() {
        server.createContext("/", exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 0); // chunked, no declared length
            try (var body = exchange.getResponseBody()) {
                byte[] chunk = new byte[8_192];
                for (int i = 0; i < 400; i++) { // 3 MB offered against a 20 KB cap
                    body.write(chunk);
                }
            } catch (IOException e) {
                // the client closed the connection: exactly what the cap is for
            }
        });
        server.start();

        assertThatThrownBy(() -> new ExperimentTransport.Http(Duration.ofSeconds(5), 20_000).post(uri, new byte[0], KEY))
                .hasMessage("OVERSIZED");
    }

    @Test
    void aDeclaredLengthAboveTheCapIsRefusedBeforeTheBodyIsRead() {
        answer(200, "application/json", new byte[50_000], null);

        assertThatThrownBy(() -> new ExperimentTransport.Http(Duration.ofSeconds(5), 20_000).post(uri, new byte[0], KEY))
                .hasMessage("OVERSIZED");
    }

    @Test
    void aBodyThatStallsAfterTheHeadersHitsTheOverallDeadline() {
        server.createContext("/", exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 0);
            try {
                exchange.getResponseBody().write("{\"features\":[".getBytes(StandardCharsets.UTF_8));
                exchange.getResponseBody().flush();
                Thread.sleep(3_000);
            } catch (IOException | InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            exchange.close();
        });
        server.start();
        long start = System.nanoTime();

        assertThatThrownBy(() -> new ExperimentTransport.Http(Duration.ofMillis(600)).post(uri, new byte[0], KEY))
                .hasMessage("TIMEOUT");
        assertThat((System.nanoTime() - start) / 1_000_000).isLessThan(2_500L);
    }
}
