package com.tripsync.routing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.sun.net.httpserver.HttpServer;
import com.tripsync.routing.RoutingProviderException.Category;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The outbound call, against a local server standing in for the provider. */
class GeoapifyRoutingProviderTest {

    private static final Point FROM = Point.of(38.7077512, -9.136592);
    private static final Point TO = Point.of(38.713909, -9.133476);

    private HttpServer server;
    private volatile int status = 200;
    private volatile String contentType = "application/json; charset=utf-8";
    private volatile byte[] body = RoutingTestSupport.answer();
    private volatile long delayMillis;
    private final List<String> queries = new ArrayList<>();

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            synchronized (queries) {
                queries.add(exchange.getRequestURI().getRawQuery());
            }
            try {
                Thread.sleep(delayMillis);
            } catch (InterruptedException e) {
                return;
            }
            exchange.getResponseHeaders().set("Content-Type", contentType);
            if (status >= 300 && status < 400) {
                exchange.getResponseHeaders().set("Location", "/elsewhere");
            }
            exchange.sendResponseHeaders(status, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private GeoapifyRoutingProvider provider(Duration timeout, Integer maxBytes) {
        RoutingProperties properties = new RoutingProperties(RoutingTestSupport.FAKE_KEY, null, timeout, null,
                maxBytes, null, null, null, null, null, null, null, null, null, null, null, null);
        return new GeoapifyRoutingProvider(properties,
                URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1/routing"));
    }

    private Optional<Route> ask() {
        return provider(null, null).route(RoutingMode.DRIVE, FROM, TO);
    }

    private Category failure() {
        RoutingProviderException e = catchThrowableOfType(RoutingProviderException.class, this::ask);
        assertThat(e).hasNoCause();
        assertThat(e.getMessage()).doesNotContain(RoutingTestSupport.FAKE_KEY).doesNotContain("38.7")
                .doesNotContain("127.0.0.1");
        return e.category();
    }

    @Test
    void sendsRoundedWaypointsLatitudeFirstWithTheModeAndKeyExactlyOnce() {
        Route route = ask().orElseThrow();

        assertThat(queries).containsExactly("waypoints=38.70775%2C-9.13659%7C38.71391%2C-9.13348&mode=drive&apiKey="
                + RoutingTestSupport.FAKE_KEY);
        assertThat(route.distanceMeters()).isEqualTo(1670);
        assertThat(route.durationSeconds()).isEqualTo(1774);
        assertThat(route.points()).containsExactly(List.of(-9.136546, 38.707748), List.of(-9.133476, 38.713909));
    }

    @Test
    void a400SayingThereIsNoWayIsAnAnswerAndAnyOther400IsAFailure() {
        status = 400;
        for (String message : new String[] {"No suitable edges near location. Please check waypoint order.",
                "Cannot reach destination - too far from a transit stop", "No path could be found for input"}) {
            body = ("{\"statusCode\":400,\"message\":\"" + message + "\"}").getBytes(StandardCharsets.UTF_8);
            assertThat(ask()).isEmpty();
        }
        body = "{\"statusCode\":400,\"message\":\"Invalid parameter mode\"}".getBytes(StandardCharsets.UTF_8);
        assertThat(failure()).isEqualTo(Category.REQUEST_REJECTED);
        body = "not json".getBytes(StandardCharsets.UTF_8);
        assertThat(failure()).isEqualTo(Category.REQUEST_REJECTED);
    }

    @Test
    void failuresAreCategorisedAndNeverRetried() {
        int[] statuses = {401, 403, 429, 500, 503, 302, 404};
        Category[] categories = {Category.KEY_REJECTED, Category.KEY_REJECTED, Category.RATE_LIMITED,
                Category.SERVER_ERROR, Category.SERVER_ERROR, Category.REDIRECT, Category.REQUEST_REJECTED};
        for (int i = 0; i < statuses.length; i++) {
            status = statuses[i];
            queries.clear();
            assertThat(failure()).as("status %d", statuses[i]).isEqualTo(categories[i]);
            assertThat(queries).hasSize(1);
        }
    }

    @Test
    void anAnswerThatIsNotJsonTooLargeTooSlowOrUnreachableFails() {
        contentType = "text/html";
        assertThat(failure()).isEqualTo(Category.MALFORMED);

        contentType = "application/json";
        body = new byte[4096];
        assertThat(catchThrowableOfType(RoutingProviderException.class,
                () -> provider(null, 1024).route(RoutingMode.WALK, FROM, TO)).category())
                .isEqualTo(Category.OVERSIZED);

        delayMillis = 1500;
        assertThat(catchThrowableOfType(RoutingProviderException.class,
                () -> provider(Duration.ofMillis(200), null).route(RoutingMode.WALK, FROM, TO)).category())
                .isEqualTo(Category.TIMEOUT);

        server.stop(0);
        delayMillis = 0;
        assertThat(failure()).isIn(Category.NETWORK, Category.TIMEOUT);
    }
}
