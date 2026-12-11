package com.tripsync.snapshot;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

/** The real client against a loopback server of this test: the only "network" these tests use. */
class WikidataTransportTest {

    private static final String AGENT = "TripSyncSnapshots/0.1 (test-contact)";
    private HttpServer server;
    private final AtomicReference<String> seenAgent = new AtomicReference<>();
    private final AtomicReference<String> seenAccept = new AtomicReference<>();
    private final AtomicReference<String> seenQuery = new AtomicReference<>();

    @AfterEach
    void stop() {
        if (server != null) {
            server.stop(0);
        }
    }

    private WikidataTransport.Http serve(int status, String type, byte[] body, int maxBytes) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/sparql", exchange -> {
            seenAgent.set(exchange.getRequestHeaders().getFirst("User-Agent"));
            seenAccept.set(exchange.getRequestHeaders().getFirst("Accept"));
            seenQuery.set(exchange.getRequestURI().getRawQuery());
            if (type != null) {
                exchange.getResponseHeaders().add("Content-Type", type);
            }
            if (status >= 300 && status < 400) {
                exchange.getResponseHeaders().add("Location", "http://127.0.0.1:1/elsewhere");
            }
            exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
            if (body.length > 0) {
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(body);
                }
            }
            exchange.close();
        });
        server.start();
        return new WikidataTransport.Http("http://127.0.0.1:" + server.getAddress().getPort() + "/sparql", maxBytes);
    }

    private static String category(Runnable call) {
        try {
            call.run();
        } catch (SnapshotException e) {
            return e.category();
        }
        return "NO_EXCEPTION";
    }

    @Test
    void sendsOneGetWithTheUserAgentTheJsonAcceptAndTheEncodedQuery() throws Exception {
        byte[] body = "{\"results\":{\"bindings\":[]}}".getBytes(StandardCharsets.UTF_8);
        var http = serve(200, "application/sparql-results+json;charset=utf-8", body, 1024);

        byte[] answer = http.query("SELECT ?x WHERE { ?x ?y \"é & ü\" }", AGENT, Duration.ofSeconds(5));

        assertThat(answer).isEqualTo(body);
        assertThat(seenAgent.get()).isEqualTo(AGENT);
        assertThat(seenAccept.get()).isEqualTo("application/sparql-results+json");
        assertThat(java.net.URLDecoder.decode(seenQuery.get().substring("query=".length()), StandardCharsets.UTF_8))
                .isEqualTo("SELECT ?x WHERE { ?x ?y \"é & ü\" }");
    }

    @Test
    void refusesWithoutAnInformativeUserAgentBeforeAnyRequest() throws Exception {
        var http = serve(200, "application/json", new byte[] {'{', '}'}, 1024);

        assertThat(category(() -> http.query("q", null, Duration.ofSeconds(1)))).isEqualTo("USER_AGENT_REQUIRED");
        assertThat(category(() -> http.query("q", "Mozilla/5.0", Duration.ofSeconds(1)))).isEqualTo("USER_AGENT_REQUIRED");
        assertThat(category(() -> http.query("q", "A/1 (x)\r\nX: y", Duration.ofSeconds(1)))).isEqualTo("USER_AGENT_REQUIRED");
        assertThat(seenAgent.get()).isNull();
    }

    @Test
    void mapsStatusesToBareCategoriesAndNeverFollowsARedirect() throws Exception {
        assertThat(category(() -> {
            try {
                serve(429, "application/json", "x".getBytes(), 1024).query("q", AGENT, Duration.ofSeconds(5));
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        })).isEqualTo("RATE_LIMITED");
        stop();
        assertThat(category(() -> {
            try {
                serve(503, "application/json", "x".getBytes(), 1024).query("q", AGENT, Duration.ofSeconds(5));
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        })).isEqualTo("RATE_LIMITED");
        stop();
        assertThat(category(() -> {
            try {
                serve(500, "application/json", "x".getBytes(), 1024).query("q", AGENT, Duration.ofSeconds(5));
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        })).isEqualTo("SERVER_ERROR");
        stop();
        assertThat(category(() -> {
            try {
                serve(302, "text/html", "x".getBytes(), 1024).query("q", AGENT, Duration.ofSeconds(5));
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        })).isEqualTo("REDIRECT");
        stop();
        assertThat(category(() -> {
            try {
                serve(400, "text/plain", "bad".getBytes(), 1024).query("q", AGENT, Duration.ofSeconds(5));
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        })).isEqualTo("REQUEST_REJECTED");
    }

    @Test
    void anAnswerThatIsNotJsonOrIsTooBigIsRefused() throws Exception {
        var html = serve(200, "text/html", "<html>".getBytes(), 1024);
        assertThat(category(() -> html.query("q", AGENT, Duration.ofSeconds(5)))).isEqualTo("NOT_JSON");
        stop();
        var big = serve(200, "application/json", new byte[2048], 1024);
        assertThat(category(() -> big.query("q", AGENT, Duration.ofSeconds(5)))).isEqualTo("OVERSIZED");
    }

    @Test
    void theBodyIsReadOnlyUpToTheLimitPlusOneByte() throws Exception {
        var in = new java.io.ByteArrayInputStream(new byte[10_000]);

        assertThatThrownBy(() -> WikidataTransport.readWithin(in, 100, Duration.ofSeconds(5).toNanos()))
                .isInstanceOfSatisfying(SnapshotException.class, e -> assertThat(e.category()).isEqualTo("OVERSIZED"));
        assertThat(in.available()).isGreaterThanOrEqualTo(10_000 - 101);
        assertThat(WikidataTransport.readWithin(new java.io.ByteArrayInputStream(new byte[100]), 100, 1_000_000_000L)).hasSize(100);
    }

    @Test
    void aServerThatNeverAnswersEndsAtTheDeadline() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/sparql", exchange -> {
            try {
                Thread.sleep(5_000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            exchange.close();
        });
        server.start();
        var http = new WikidataTransport.Http("http://127.0.0.1:" + server.getAddress().getPort() + "/sparql", 1024);

        long started = System.nanoTime();
        assertThat(category(() -> http.query("q", AGENT, Duration.ofMillis(400)))).isEqualTo("TIMEOUT");
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(3));
    }

    @Test
    void aBodyThatStallsAfterTheHeadersEndsAtTheOverallDeadline() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/sparql", exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 100);
            OutputStream out = exchange.getResponseBody();
            out.write('{');
            out.flush();
            try {
                Thread.sleep(5_000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            exchange.close();
        });
        server.start();
        var http = new WikidataTransport.Http("http://127.0.0.1:" + server.getAddress().getPort() + "/sparql", 1024);

        long started = System.nanoTime();
        assertThat(category(() -> http.query("q", AGENT, Duration.ofMillis(600)))).isEqualTo("TIMEOUT");
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(3));
    }

    @Test
    void theEndpointIsTheOfficialOneAndHttps() {
        assertThat(WikidataTransport.ENDPOINT).isEqualTo("https://query-next.wikidata.org/sparql");
        assertThat(WikidataTransport.DEADLINE).isLessThanOrEqualTo(Duration.ofSeconds(90));
        assertThat(WikidataTransport.MAX_BYTES).isEqualTo(4 * 1024 * 1024);
    }
}
